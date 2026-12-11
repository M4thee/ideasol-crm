import { GRANT_MICROSOFT_ACCOUNT } from "./microsoft-account";
import { GRANT_INTERNAL_FOLDER, GRANT_SIGNATURE_FOLDER } from "./folder-layout";
import { GrantError } from "./auth";
import {
  readGrantMicrosoftConnection,
  rotateGrantMicrosoftConnection,
} from "./microsoft-connection";
export type DriveItem = {
  id: string;
  name: string;
  eTag?: string;
  folder?: unknown;
  parentReference?: { driveId: string; id?: string };
  sharepointIds?: { siteUrl: string; listId: string; listItemId: string };
};
type ShareLink = {
  RequiresPassword?: boolean;
  IsActive?: boolean;
  AllowsAnonymousAccess?: boolean;
  IsEditLink?: boolean;
  Url?: string;
  ShareId?: string;
};
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
function unwrap(v: unknown) {
  const r = object(v);
  return object(r.d || r);
}
export async function oneDriveError(
  response: Response,
  stage: string,
  message: string,
) {
  const body = await response.json().catch(() => ({}));
  const rawCode = object(
    object(body).error || object(body)["odata.error"],
  ).code;
  const code =
    typeof rawCode === "string" && /^[a-zA-Z0-9_., -]{1,100}$/.test(rawCode)
      ? rawCode
      : "unknown";
  // Never include provider messages, URLs, tokens, passwords or client details.
  const requestId =
    response.headers.get("request-id") || response.headers.get("sprequestguid");
  console.warn(
    "[grants-onedrive]",
    JSON.stringify({
      stage,
      status: response.status,
      code,
      requestId:
        requestId && /^[a-f0-9-]{36}$/i.test(requestId) ? requestId : undefined,
    }),
  );
  return new GrantError(
    `${message} (Microsoft: ${response.status}, ${code}; etap: ${stage}).`,
    503,
  );
}
export function verifyProtectedLink(
  value: unknown,
  origin: string,
): ShareLink & { Url: string; ShareId: string } {
  const l = object(value) as ShareLink;
  if (
    l.RequiresPassword !== true ||
    l.IsActive !== true ||
    l.AllowsAnonymousAccess !== true ||
    l.IsEditLink !== false ||
    !l.Url ||
    !l.ShareId
  )
    throw new GrantError(
      "OneDrive nie potwierdził ochrony hasłem. Dokumenty nie zostały udostępnione klientowi.",
      503,
    );
  const url = new URL(l.Url);
  if (url.origin !== origin || url.protocol !== "https:")
    throw new GrantError("Niepoprawny adres linku OneDrive.", 503);
  return l as ShareLink & { Url: string; ShareId: string };
}
function rootUrl() {
  const raw = process.env.GRANTS_ONEDRIVE_ROOT_URL;
  if (!raw)
    throw new GrantError(
      "Administrator musi skonfigurować firmowy folder OneDrive.",
      503,
    );
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    !/^[a-z0-9-]+(?:-my)?\.sharepoint\.com$/i.test(url.hostname)
  )
    throw new GrantError("Niepoprawny firmowy folder OneDrive.", 503);
  return url;
}
export class GrantOneDrive {
  private constructor(
    private graphToken: string,
    private sharePointToken: string,
    readonly origin: string,
    readonly root: DriveItem,
    readonly driveId: string,
  ) {}
  static async connect(refreshOverride?: string) {
    const root = rootUrl();
    const connection = refreshOverride
      ? null
      : await readGrantMicrosoftConnection();
    const refresh =
      refreshOverride ||
      connection?.refreshToken ||
      process.env.GRANTS_SHAREPOINT_REFRESH_TOKEN ||
      process.env.MICROSOFT_DELEGATED_REFRESH_TOKEN;
    if (!refresh)
      throw new GrantError(
        "Microsoft 365 wymaga połączenia konta do zabezpieczania folderów hasłem.",
        503,
      );
    const filesScope =
      refreshOverride ||
      connection?.accountLabel?.toLowerCase() === GRANT_MICROSOFT_ACCOUNT
        ? "Files.ReadWrite.All"
        : "Files.ReadWrite";
    async function delegatedToken(resource: string) {
      const response = await fetch(
        `https://login.microsoftonline.com/${encodeURIComponent(process.env.MICROSOFT_TENANT_ID || "")}/oauth2/v2.0/token`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: process.env.MICROSOFT_CLIENT_ID || "",
            client_secret: process.env.MICROSOFT_CLIENT_SECRET || "",
            grant_type: "refresh_token",
            refresh_token: refresh!,
            // Explicit resource scopes prevent a refresh from retaining the old
            // Teams audience when the account gains access to a second API.
            scope:
              resource === "https://graph.microsoft.com"
                ? `${resource}/${filesScope} ${resource}/User.Read`
                : `${resource}/AllSites.FullControl`,
          }),
          signal: AbortSignal.timeout(20000),
          cache: "no-store",
        },
      );
      const data = await response.json();
      if (!response.ok || typeof data.access_token !== "string")
        throw new GrantError(
          "Połączone konto Microsoft 365 wymaga ponownego logowania lub zgody na dostęp do plików OneDrive i zabezpieczania folderów SharePoint.",
          503,
        );
      console.info(
        "[grants-onedrive-access]",
        JSON.stringify({
          resource:
            resource === "https://graph.microsoft.com" ? "Graph" : "SharePoint",
          scopes:
            typeof data.scope === "string"
              ? data.scope
                  .split(" ")
                  .map((scope: string) => scope.split("/").at(-1) || "")
                  .filter((scope: string) =>
                    /^[a-zA-Z0-9_.-]{1,80}$/.test(scope),
                  )
              : [],
        }),
      );
      return {
        accessToken: data.access_token as string,
        refreshToken:
          typeof data.refresh_token === "string" ? data.refresh_token : null,
      };
    }
    // Use the same connected account for file writes and SharePoint sharing.
    // Application-only Graph permissions may allow reads but refuse folder creation.
    const [graph, sharePoint] = await Promise.all([
      delegatedToken("https://graph.microsoft.com"),
      delegatedToken(root.origin),
    ]);
    const token = graph.accessToken,
      sharePointToken = sharePoint.accessToken;
    if (connection && (sharePoint.refreshToken || graph.refreshToken))
      await rotateGrantMicrosoftConnection(
        connection.encrypted,
        (sharePoint.refreshToken || graph.refreshToken)!,
      );
    const shareId = "u!" + Buffer.from(root.href).toString("base64url");
    const r = await fetch(
      `https://graph.microsoft.com/v1.0/shares/${shareId}/driveItem`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!r.ok)
      throw await oneDriveError(
        r,
        "root",
        "CRM nie ma dostępu do wskazanego folderu OneDrive. Sprawdź uprawnienia Microsoft 365.",
      );
    const item = (await r.json()) as DriveItem;
    if (!item.folder || !item.parentReference?.driveId)
      throw new GrantError("Wskazany link nie prowadzi do folderu.", 503);
    return new GrantOneDrive(
      token,
      sharePointToken,
      root.origin,
      item,
      item.parentReference.driveId,
    );
  }
  private base() {
    return `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(this.driveId)}`;
  }
  async catalogPdf(rawUrl: string) {
    const tenant = new URL(this.origin).hostname.replace(
      /-my\.sharepoint\.com$/,
      ".sharepoint.com",
    );
    const allowed = (raw: string) => {
      const u = new URL(raw);
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.port ||
        ![
          tenant,
          tenant.replace(".sharepoint.com", "-my.sharepoint.com"),
        ].includes(u.hostname)
      )
        throw new GrantError(
          "Karta produktu musi pochodzić z firmowego SharePoint lub OneDrive.",
          422,
        );
      return u.href;
    };
    const url = allowed(rawUrl);
    const shareId = "u!" + Buffer.from(url).toString("base64url");
    let response = await fetch(
      `https://graph.microsoft.com/v1.0/shares/${shareId}/driveItem/content`,
      {
        headers: { Authorization: `Bearer ${this.graphToken}` },
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      },
    );
    for (
      let i = 0;
      response.status >= 300 && response.status < 400 && i < 3;
      i++
    ) {
      const location = response.headers.get("location");
      if (!location) break;
      // The Graph credential must never be forwarded to the download host.
      response = await fetch(allowed(new URL(location, response.url).href), {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });
    }
    if (!response.ok || !response.body)
      throw new GrantError(
        "Nie udało się pobrać karty produktu z OneDrive.",
        503,
      );
    const limit = 20 * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > limit) {
      await response.body.cancel();
      throw new GrantError("Karta produktu przekracza 20 MB.", 413);
    }
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new GrantError("Karta produktu przekracza 20 MB.", 413);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
  private async graph(path: string, init: RequestInit = {}) {
    const r = await fetch(this.base() + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.graphToken}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    return r;
  }
  private async item(id: string) {
    const r = await this.graph(
      `/items/${encodeURIComponent(id)}?$select=id,name,folder,parentReference,sharepointIds`,
    );
    if (!r.ok)
      throw await oneDriveError(
        r,
        "read-folder",
        "Nie udało się odczytać folderu klienta.",
      );
    return (await r.json()) as DriveItem;
  }
  private async spBase(id: string, caseFolderId?: string) {
    if (caseFolderId) await this.verifyPrivateCaseFolder(caseFolderId);
    const item = await this.item(id),
      s = item.sharepointIds;
    if (
      !item.folder ||
      id === this.root.id ||
      item.parentReference?.id !== (caseFolderId || this.root.id) ||
      (caseFolderId && item.name !== GRANT_SIGNATURE_FOLDER) ||
      item.parentReference?.driveId !== this.driveId
    )
      throw new GrantError(
        "Folder klienta nie znajduje się bezpośrednio w skonfigurowanym folderze PME2. Operacja została wstrzymana.",
        503,
      );
    if (
      !s ||
      new URL(s.siteUrl).origin !== this.origin ||
      !/^[a-f0-9-]{36}$/i.test(s.listId) ||
      !/^\d+$/.test(s.listItemId)
    )
      throw new GrantError(
        "Nie udało się odczytać uprawnień folderu klienta.",
        503,
      );
    return `${s.siteUrl.replace(/\/$/, "")}/_api/web/lists('${s.listId}')/GetItemById(${s.listItemId})`;
  }
  async verifyPrivateCaseFolder(id: string) {
    await this.verifyPrivateRoot();
    const item = await this.item(id);
    if (
      id === this.root.id ||
      !item.folder ||
      item.parentReference?.id !== this.root.id ||
      item.parentReference?.driveId !== this.driveId
    )
      throw new GrantError(
        "Folder SID nie znajduje się w skonfigurowanym folderze PME2.",
        503,
      );
    await this.verifyNoPublicLink(id);
  }
  async verifyPrivateFolderLink(id: string) {
    await this.verifyNoPublicLink(id);
  }
  private async verifyNoPublicLink(id: string) {
    const r = await this.graph(`/items/${encodeURIComponent(id)}/permissions`);
    if (!r.ok)
      throw await oneDriveError(
        r,
        "verify-private-folder",
        "Nie udało się potwierdzić prywatności folderu wewnętrznego.",
      );
    const permissions = await r.json();
    if (!Array.isArray(permissions.value) || permissions["@odata.nextLink"])
      throw new GrantError(
        "Nie potwierdzono pełnej listy uprawnień folderu wewnętrznego.",
        503,
      );
    if (
      permissions.value.some(
        (p: unknown) => object(object(p).link).scope === "anonymous",
      )
    )
      throw new GrantError(
        "Folder SID lub Komplet dokumentów ma link publiczny. Operacja została wstrzymana.",
        503,
      );
  }
  async verifyPrivateDocuments(caseFolderId: string, id: string) {
    await this.verifyPrivateCaseFolder(caseFolderId);
    const item = await this.item(id);
    if (
      !item.folder ||
      item.name !== GRANT_INTERNAL_FOLDER ||
      item.parentReference?.id !== caseFolderId ||
      item.parentReference?.driveId !== this.driveId
    )
      throw new GrantError(
        "Nie potwierdzono położenia folderu Komplet dokumentów.",
        503,
      );
    await this.verifyNoPublicLink(id);
  }
  async createCaseSubfolder(caseFolderId: string, name: string) {
    if (![GRANT_INTERNAL_FOLDER, GRANT_SIGNATURE_FOLDER].includes(name))
      throw new GrantError("Nieprawidłowy podfolder dokumentacji.", 409);
    await this.verifyPrivateCaseFolder(caseFolderId);
    const response = await this.graph(
      `/items/${encodeURIComponent(caseFolderId)}/children`,
      {
        method: "POST",
        body: JSON.stringify({
          name,
          folder: {},
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      },
    );
    const result =
      response.status === 409
        ? await this.graph(
            `/items/${encodeURIComponent(caseFolderId)}:/${encodeURIComponent(name)}`,
          )
        : response;
    if (!result.ok)
      throw await oneDriveError(
        result,
        "create-subfolder",
        "Nie udało się utworzyć podfolderu dokumentacji.",
      );
    const item = (await result.json()) as DriveItem;
    if (
      !item.folder ||
      item.name !== name ||
      item.parentReference?.id !== caseFolderId ||
      item.parentReference?.driveId !== this.driveId
    )
      throw new GrantError(
        "Nie potwierdzono utworzonego podfolderu dokumentacji.",
        503,
      );
    return item;
  }
  private async sp(url: string, init: RequestInit = {}) {
    if (new URL(url).origin !== this.origin)
      throw new Error("Invalid SharePoint origin");
    const r = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.sharePointToken}`,
        Accept: "application/json;odata=nometadata",
        "Content-Type": "application/json;odata=nometadata",
        ...init.headers,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(25000),
    });
    if (!r.ok)
      throw await oneDriveError(
        r,
        url.split("/").at(-1)?.split("?")[0] || "sharepoint",
        "Microsoft 365 nie zezwolił na zabezpieczenie folderu. Sprawdź połączenie SharePoint i uprawnienia do udostępniania.",
      );
    const body = await r.text();
    return body.trim() ? unwrap(JSON.parse(body)) : {};
  }
  async createFolder(caseId: string) {
    await this.verifyPrivateRoot();
    const name = `_CRM-PME2-${caseId}`;
    const r = await this.graph(
      `/items/${encodeURIComponent(this.root.id)}/children`,
      {
        method: "POST",
        body: JSON.stringify({
          name,
          folder: {},
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      },
    );
    if (r.status === 409) {
      const existing = await this.graph(
        `/items/${encodeURIComponent(this.root.id)}:/${encodeURIComponent(name)}`,
      );
      if (existing.ok) {
        const item = (await existing.json()) as DriveItem;
        if (item.folder) return item;
      }
    }
    if (!r.ok)
      throw await oneDriveError(
        r,
        "create-folder",
        "Nie udało się utworzyć folderu klienta.",
      );
    return (await r.json()) as DriveItem;
  }
  async protect(id: string, password: string, caseFolderId?: string) {
    const base = await this.spBase(id, caseFolderId);
    // Only a new, empty CRM-owned folder reaches this branch. Retain the connecting owner's control, not parent sharing links.
    await this.sp(
      `${base}/breakroleinheritance(copyRoleAssignments=false,clearSubscopes=true)`,
      { method: "POST" },
    );
    const isolated = await this.sp(`${base}?$select=HasUniqueRoleAssignments`);
    if (isolated.HasUniqueRoleAssignments !== true)
      throw new GrantError(
        "Nie potwierdzono osobnych uprawnień folderu klienta.",
        503,
      );
    return this.passwordLink(id, base, password, caseFolderId);
  }
  async changeProtectedPassword(
    id: string,
    linkId: string,
    password: string,
    caseFolderId?: string,
  ) {
    // Only unsent packages reach this operation. SharePoint can return an existing
    // link without applying a changed password, so retire it before creating its
    // replacement. The folder stays private between these steps.
    const info = await this.protectedFolderLinks(id, caseFolderId);
    const anonymous = info.filter(
      (x) => x.IsActive === true && x.AllowsAnonymousAccess === true,
    );
    if (anonymous.some((x) => x.ShareId !== linkId))
      throw new GrantError(
        "Folder ma inny link publiczny. Sprawdź jego zabezpieczenia.",
        503,
      );
    const existing = anonymous.find((x) => x.ShareId === linkId);
    if (existing) {
      const link = verifyProtectedLink(existing, this.origin);
      const response = await this.graph(
        `/items/${encodeURIComponent(id)}/permissions`,
      );
      if (!response.ok)
        throw await oneDriveError(
          response,
          "password-link-permissions",
          "Nie udało się sprawdzić linku przed zmianą hasła.",
        );
      const permissions = await response.json();
      if (!Array.isArray(permissions.value) || permissions["@odata.nextLink"])
        throw new GrantError(
          "Nie potwierdzono uprawnień linku. Zmiana została wstrzymana.",
          503,
        );
      const matching = permissions.value.filter(
        (p: Record<string, unknown>) => {
          const l = object(p.link);
          return (
            l.scope === "anonymous" &&
            l.type === "view" &&
            typeof p.id === "string" &&
            typeof l.webUrl === "string" &&
            new URL(l.webUrl).origin === this.origin &&
            new URL(l.webUrl).pathname === new URL(link.Url).pathname
          );
        },
      );
      if (matching.length !== 1)
        throw new GrantError(
          "Nie potwierdzono jednoznacznego linku do zmiany hasła.",
          503,
        );
      const removed = await this.graph(
        `/items/${encodeURIComponent(id)}/permissions/${encodeURIComponent(matching[0].id)}`,
        { method: "DELETE" },
      );
      if (!removed.ok && removed.status !== 404)
        throw await oneDriveError(
          removed,
          "retire-password-link",
          "Nie udało się unieważnić poprzedniego linku.",
        );
    }
    // A retry after retiring the old link may find no anonymous link at all.
    const remaining = await this.protectedFolderLinks(id, caseFolderId);
    if (
      remaining.some(
        (x) => x.IsActive === true && x.AllowsAnonymousAccess === true,
      )
    )
      throw new GrantError(
        "Poprzedni link jest nadal aktywny. Zmiana hasła została wstrzymana.",
        503,
      );
    return this.passwordLink(
      id,
      await this.spBase(id, caseFolderId),
      password,
      caseFolderId,
    );
  }
  private async passwordLink(
    id: string,
    base: string,
    password: string,
    caseFolderId?: string,
  ) {
    const response = await this.sp(`${base}/ShareLink`, {
      method: "POST",
      body: JSON.stringify({
        request: {
          createLink: true,
          emailData: null,
          settings: {
            allowAnonymousAccess: true,
            linkKind: 6,
            role: 1,
            restrictShareMembership: false,
            updatePassword: true,
            password,
            scope: 0,
          },
        },
      }),
    });
    const result = object(response.ShareLink || response),
      link = verifyProtectedLink(
        result.sharingLinkInfo || result.SharingLinkInfo,
        this.origin,
      );
    await this.verify(id, link.ShareId, caseFolderId);
    return { url: link.Url, linkId: link.ShareId };
  }
  async verify(id: string, linkId: string, caseFolderId?: string) {
    const info = await this.protectedFolderLinks(id, caseFolderId);
    const wanted = info.find((x) => x.ShareId === linkId);
    const link = verifyProtectedLink(wanted, this.origin);
    if (
      info.some(
        (x) =>
          x.IsActive === true &&
          x.AllowsAnonymousAccess === true &&
          x.ShareId !== linkId,
      )
    )
      throw new GrantError(
        "Folder ma dodatkowy link publiczny. Wysyłka została wstrzymana.",
        503,
      );
    return { url: link.Url, linkId: link.ShareId };
  }
  private async protectedFolderLinks(id: string, caseFolderId?: string) {
    await this.verifyPrivateRoot();
    const base = await this.spBase(id, caseFolderId),
      isolated = await this.sp(`${base}?$select=HasUniqueRoleAssignments`);
    if (isolated.HasUniqueRoleAssignments !== true)
      throw new GrantError(
        "Folder odziedziczył inne uprawnienia. Wysyłka została wstrzymana.",
        503,
      );
    // SharePoint does not include permissionsInformation unless explicitly expanded.
    const response = await this.sp(
      `${base}/GetSharingInformation?$select=permissionsInformation&$expand=permissionsInformation`,
      { method: "POST", body: "{}" },
    );
    const result = object(response.GetSharingInformation || response),
      permissions = object(
        result.permissionsInformation || result.PermissionsInformation,
      ),
      raw = permissions.links || permissions.Links;
    const links = Array.isArray(raw) ? raw : object(raw).results;
    if (!Array.isArray(links))
      throw new GrantError(
        "Nie udało się sprawdzić ochrony linku OneDrive.",
        503,
      );
    return links.map((x) =>
      object(object(x).linkDetails || object(x).LinkDetails || x),
    );
  }
  async verifyPrivateRoot() {
    // Anonymous access must never enumerate PME2 or the enclosing document library.
    // Do not change their ACLs here: fail closed if an administrator shares them.
    for (const path of [
      `/items/${encodeURIComponent(this.root.id)}/permissions`,
      "/root/permissions",
    ]) {
      const response = await this.graph(path);
      if (!response.ok)
        throw await oneDriveError(
          response,
          "verify-private-root",
          "Nie udało się sprawdzić prywatności folderu PME2 i biblioteki Dotacje.",
        );
      const permissions = await response.json();
      if (!Array.isArray(permissions.value) || permissions["@odata.nextLink"])
        throw new GrantError(
          "Nie potwierdzono pełnej listy uprawnień folderu bazowego. Operacja została wstrzymana.",
          503,
        );
      if (
        permissions.value.some(
          (permission: unknown) =>
            object(object(permission).link).scope === "anonymous",
        )
      )
        throw new GrantError(
          "Folder PME2 lub biblioteka Dotacje ma link publiczny. Usuń ten link przed przygotowaniem dokumentów klientów.",
          503,
        );
    }
  }
  async rename(id: string, name: string, caseSuffix: string) {
    for (const candidate of [name, `${name} (${caseSuffix})`]) {
      const r = await this.graph(`/items/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: candidate,
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      });
      if (r.ok) return ((await r.json()) as DriveItem).name;
      if (r.status !== 409) break;
    }
    throw new GrantError(
      "Nie udało się nadać folderowi numeru SID. Sprawdź kolizję nazw w SharePoint.",
      503,
    );
  }
  async put(
    id: string,
    name: string,
    bytes: Uint8Array,
    mimeType: string,
    eTag?: string,
  ) {
    const r = await this.graph(
      `/items/${encodeURIComponent(id)}:/${encodeURIComponent(name)}:/content`,
      {
        method: "PUT",
        headers: {
          "Content-Type": mimeType,
          ...(eTag ? { "If-Match": eTag } : {}),
        },
        body: new Uint8Array(bytes),
      },
    );
    if (!r.ok)
      throw new GrantError(
        "Nie udało się zapisać dokumentu w OneDrive. Wysyłka nie została zakończona.",
        503,
      );
    return (await r.json()) as DriveItem;
  }
  async removePreparedDocument(folderId: string, id: string, eTag: string) {
    if (!eTag)
      throw new GrantError(
        "Nie można potwierdzić wersji pliku w OneDrive.",
        409,
      );
    const item = await this.graph(
      `/items/${encodeURIComponent(id)}?$select=id,parentReference`,
    );
    if (item.status === 404) return;
    if (!item.ok || (await item.json()).parentReference?.id !== folderId)
      throw new GrantError(
        "Plik przeniesiono w OneDrive. Sprawdź folder przed aktualizacją.",
        409,
      );
    const r = await this.graph(`/items/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "If-Match": eTag },
    });
    if (!r.ok && r.status !== 404)
      throw new GrantError(
        "Nie można usunąć poprzedniej wersji załącznika. Sprawdź, czy plik zmieniono w OneDrive.",
        409,
      );
  }
  async pdf(itemId: string) {
    const r = await this.graph(
      `/items/${encodeURIComponent(itemId)}/content?format=pdf`,
      { headers: { Accept: "application/pdf" } },
    );
    if (!r.ok)
      throw new GrantError(
        "Microsoft 365 nie przekonwertował dokumentu do PDF. Możesz ponowić przygotowanie pakietu.",
        503,
      );
    const bytes = Buffer.from(await r.arrayBuffer());
    if (
      bytes.subarray(0, 5).toString() !== "%PDF-" ||
      bytes.length > 10 * 1024 * 1024
    )
      throw new GrantError("Niepoprawny dokument PDF z Microsoft 365.", 503);
    return bytes;
  }
  async removeTemporaryDocument(id: string) {
    const r = await this.graph(`/items/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!r.ok && r.status !== 404)
      throw new GrantError("Nie udało się uporządkować plików pakietu.", 503);
  }
  async removeEmptyTestFolder(id: string) {
    const item = await this.item(id);
    if (!item.folder || !item.name.startsWith("_CRM-PME2-test-"))
      throw new Error("Not a test folder");
    const r = await this.graph(
      `/items/${encodeURIComponent(id)}/children?$top=1`,
    );
    if (!r.ok || (await r.json()).value?.length !== 0)
      throw new Error("Test folder is not empty");
    await this.removeTemporaryDocument(id);
  }
}
