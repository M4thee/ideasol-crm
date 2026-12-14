import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { unzipSync, strFromU8 } from "fflate";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/"))
      return next(
        new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href,
        context,
      );
    if (
      specifier.startsWith(".") &&
      context.parentURL?.endsWith(".ts") &&
      !/\.[a-z]+$/i.test(specifier)
    )
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".ts") && !url.includes("/node_modules/"))
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.GRANTS_SECRET_KEY = "12".repeat(32);
const { grantFolderLink } = await import("../lib/grants/folder-link.ts");
const {
  normalizeGrantData,
  hasGrantDataChanges,
  validateGrantData,
  grantFolderName,
} = await import("../lib/grants/pme2.ts");
const {
  prefillGrant,
  mergeMissingGrantData,
  grantContractCost,
  applyGrantContractCost,
  editedGrantAddress,
} = await import("../lib/grants/prefill.ts");
const { generateGrantDocuments, fillGrantTemplate, grantDocumentValues } =
  await import("../lib/grants/documents.ts");
const { deliverGrantOnce } = await import("../lib/grants/delivery.ts");
const { encryptGrantSecret, decryptGrantSecret, grantPassword } = await import(
  "../lib/grants/secret.ts"
);
test("folder link is available only for a prepared protected package and never exposes its password", () => {
  const caseId = "test-folder-case";
  const url = "https://ideasolpv.sharepoint.com/:f:/s/test/CLIENT-ONLY?e=test";
  const secret = { url, password: "Ab1234xy", passwordAppliedVersion: 1 };
  const encrypted = encryptGrantSecret(secret, caseId);
  assert.equal(grantFolderLink(encrypted, caseId, true), url);
  assert.equal(grantFolderLink(encrypted, caseId, false), null);
  assert.equal(grantFolderLink(encrypted, "another-client", true), null);
  assert.equal(grantFolderLink(null, caseId, true), null);
  assert.equal(grantFolderLink("damaged", caseId, true), null);
  for (const change of [
    { passwordAppliedVersion: undefined },
    { password: "" },
    { url: "https://ideasolpv.sharepoint.com/Dotacje/PME2" },
    { url: "https://another.sharepoint.com/:f:/s/test/CLIENT-ONLY" },
    { url: "https://ideasolpv.sharepoint.com.attacker.invalid/:f:/x" },
    { url: "http://ideasolpv.sharepoint.com/:f:/x" },
    { url: "https://user:password@ideasolpv.sharepoint.com/:f:/x" },
    { url: "javascript:alert(1)" },
  ]) {
    assert.equal(
      grantFolderLink(
        encryptGrantSecret({ ...secret, ...change }, caseId),
        caseId,
        true,
      ),
      null,
    );
  }
});
const { verifyProtectedLink } = await import("../lib/grants/onedrive.ts");
const { grantMailbox, grantSmsText, grantMailText, grantMailHtml } =
  await import("../lib/grants/message-content.ts");
test("wiadomości Dotacji używają folderu danego klienta i nie łączą hasła z linkiem", () => {
  const url =
    "https://ideasolpv-my.sharepoint.com/:f:/g/test-client?e=abc&download=1";
  assert.equal(grantMailbox, "dotacje@ideasol.pl");
  assert.equal(
    grantSmsText("Ab1234xy"),
    "Haslo do otwarcia dokumentow dotacyjnych wyslanych na adres e-mail: Ab1234xy",
  );
  assert(!grantSmsText("Ab1234xy").includes("https:"));
  assert(grantMailText(url).includes(url));
  assert(grantMailHtml(url).includes("Helvetica Neue Light"));
  assert(grantMailHtml(url).includes("font-size:9.5pt;font-weight:300"));
  assert(grantMailText(url).includes("Złota 23/101"));
  assert(!grantMailText(url).includes("Ab1234xy"));
  assert(grantMailHtml(url).includes("e=abc&amp;download=1"));
  assert(grantMailHtml(url).includes("<strong>pod tym adresem.</strong>"));
  assert.throws(() => grantMailHtml("javascript:alert(1)"));
  assert.throws(() => grantMailText("https://example.invalid/client"));
});
const fixture = normalizeGrantData({
  firstName: "Jan",
  lastName: "Żółkiewski",
  identityType: "pesel",
  identityNumber: "44051401458",
  email: "jan@example.invalid",
  phone: "500100200",
  bankAccount: "61109010140000071219812874",
  province: "świętokrzyskie",
  county: "kielecki",
  commune: "Morawica",
  city: "Bilcza",
  noStreet: "no",
  street: "Długa",
  noBuilding: "no",
  buildingNumber: "12",
  noApartment: "yes",
  postalCode: "26-026",
  postOffice: "Morawica",
  osdName: "PGE Dystrybucja",
  ppe: "590543500000000005",
  osdDocumentDate: "2026-11-18",
  connectionDate: "2026-11-17",
  storageType: "set",
  heatIncluded: "no",
  selfInstallation: "no",
  contractorName: "Wykonawca Testowy Sp. z o.o.",
  contractorAddress: "Przykładowa 1, 25-015 Kielce",
  contractorNip: "1234567890",
  storageCost: "24000",
  storageCapacity: "20.48",
  storagePower: "10",
  moduleCount: "4",
  storageInstallDate: "2026-11-16",
  storageCountry: "Chiny",
  storageManufacturer: "Producent Testowy",
  storageModel: "ME-5.12",
  storageSerials: "TEST-SN-001\nTEST-SN-002\nTEST-SN-003\nTEST-SN-004",
  islandMode: "yes",
  inverterCountry: "Chiny",
  inverterManufacturer: "Producent Testowy",
  inverterModel: "HYB-10K",
  inverterSerial: "TEST-INV-001",
  oldInverterSerial: "TEST-OLD-001",
  emsInverter: "yes",
  emsController: "no",
  emsExternal: "no",
  cyberInformed: "yes",
  etsiInformed: "yes",
  attorneyId: "00000000-0000-4000-8000-000000000001",
  attorneyEmail: "anna@example.invalid",
  attorneyName: "Anna Testowa",
  attorneyPesel: "44051401458",
  attorneyEmployer: "IdeaSol Sp. z o.o.",
  signingCity: "Kielce",
  signingDate: "2026-12-02",
});
test("zapis i ponowne otwarcie sprawy nie zgłaszają zmian po przestawieniu kluczy JSONB", () => {
  const stored = JSON.parse(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(fixture).sort(
          ([a], [b]) => a.length - b.length || a.localeCompare(b),
        ),
      ),
    ),
  );
  const reopened = normalizeGrantData(stored);
  assert.notEqual(JSON.stringify(stored), JSON.stringify(reopened));
  assert.equal(hasGrantDataChanges(stored, reopened), false);

  const edited = { ...reopened, storageCapacity: "30.72" };
  assert.equal(hasGrantDataChanges(stored, edited), true);
  assert.equal(
    hasGrantDataChanges(stored, {
      ...edited,
      storageCapacity: reopened.storageCapacity,
    }),
    false,
  );
  const savedAgain = Object.fromEntries(Object.entries(edited).reverse());
  assert.equal(
    hasGrantDataChanges(savedAgain, normalizeGrantData(savedAgain)),
    false,
  );
});
test("starszy zapis używa tych samych domyślnych wartości co formularz, a edycje pozostają wykrywalne", () => {
  const stored = {
    firstName: " Jan ",
    lastName: "Testowy",
    legacyField: "ignored",
  };
  const reopened = normalizeGrantData(stored);
  assert.equal(hasGrantDataChanges(stored, reopened), false);
  for (const [key, value] of Object.entries({
    firstName: "Anna",
    email: "anna@example.invalid",
    storageType: "storage",
    storageSerials: "TEST-001\nTEST-002",
    signingDate: "2026-12-03",
  })) {
    assert.equal(
      hasGrantDataChanges(stored, { ...reopened, [key]: value }),
      true,
      key,
    );
  }
  assert.equal(
    hasGrantDataChanges(stored, { ...reopened, firstName: "Jan " }),
    true,
  );
  assert.equal(
    hasGrantDataChanges(stored, { ...reopened, lastName: "" }),
    true,
  );
});
test("kompletny pakiet, draft i błędne dane", () => {
  assert.deepEqual(validateGrantData(fixture), {});
  assert.deepEqual(validateGrantData({ ...fixture, bankAccount: "" }), {});
  assert.deepEqual(validateGrantData(normalizeGrantData({}), false), {});
  assert.ok(
    validateGrantData({ ...fixture, identityNumber: "12345678901" })
      .identityNumber,
  );
  assert.ok(
    validateGrantData({ ...fixture, bankAccount: "0".repeat(26) }).bankAccount,
  );
  assert.ok(
    validateGrantData({ ...fixture, connectionDate: "2026-02-31" })
      .connectionDate,
  );
  assert.deepEqual(
    validateGrantData({
      ...fixture,
      osdDocumentNumber: "",
      osdDocumentDate: "",
    }),
    {},
  );
  assert.ok(
    validateGrantData({ ...fixture, storageSerials: "A\nA\nC\nD" })
      .storageSerials,
  );
  assert.ok(validateGrantData({ ...fixture, moduleCount: "31" }).moduleCount);
  assert.ok(
    validateGrantData({ ...fixture, storageSerials: "A" }).storageSerials,
  );
  assert.equal(
    validateGrantData({ ...fixture, storageSerials: "A" }, false)
      .storageSerials,
    undefined,
  );
});
test("pobieranie danych sprzedaży ma pierwszeństwo, a adres montażu jest osobny", () => {
  const { data } = prefillGrant(
    {
      full_name: "Stary Klient",
      street: "Stara",
      city: "Kielce",
      phone: "111111111",
      pesel: "stary",
    },
    {
      customer_pesel: "kolumna",
      customer_data: {
        full_name: "Jan Nowak-Kowalski",
        pesel: "44051401458",
        phone: "500100200",
        email: "test@example.invalid",
        contract_street: "Domowa",
        contract_building_number: "1",
        contract_postal_code: "25-001",
        contract_city: "Kielce",
        installation_same_as_contract: false,
        installation_street: "Montażowa",
        installation_building_number: "22/3",
        installation_postal_code: "26-026",
        installation_city: "Bilcza",
        ppe_number: "590543500000000005",
        osd_operator: "pge",
      },
    },
  );
  assert.equal(data.firstName, "Jan");
  assert.equal(data.lastName, "Nowak-Kowalski");
  assert.equal(data.identityNumber, "44051401458");
  assert.equal(data.street, "Montażowa");
  assert.equal(data.buildingNumber, "22");
  assert.equal(data.apartmentNumber, "3");
  assert.equal(data.city, "Bilcza");
  assert.match(data.clientAddress, /Domowa 1/);
  assert.equal(data.ppe, "590543500000000005");
  assert.equal(data.osdName, "PGE Dystrybucja");
  assert.equal(data.bankAccount, "");
});
test("nie miesza brakujących części adresu montażu z adresem klienta", () => {
  const { data } = prefillGrant(
    {
      full_name: "Jan Test",
      street: "Dom",
      building_number: "9",
      city: "Kielce",
    },
    { installation_same_as_contract: false, installation_city: "Kraków" },
  );
  assert.equal(data.city, "Kraków");
  assert.equal(data.street, "");
  assert.equal(data.buildingNumber, "");
  assert.equal(data.province, "");
});
test("adres identyczny i historyczny pełny adres", () => {
  const base = {
    full_name: "Jan Test",
    street: "Dom",
    building_number: "9",
    postal_code: "25-015",
    city: "Kielce",
  };
  assert.equal(
    prefillGrant(base, { installation_same_as_contract: true }).data.street,
    "Dom",
  );
  assert.equal(
    prefillGrant(
      {},
      {
        customer_data: { installation_address: "Złota 23/101, 25-015 Kielce" },
      },
    ).data.apartmentNumber,
    "101",
  );
});
test("adres poprawiony w umowie zastępuje starsze kolumny i nie miesza części", () => {
  const client = {
    street: "Stara",
    building_number: "1",
    city: "Kraków",
    postal_code: "30-001",
  };
  const sale = {
    installation_same_as_contract: true,
    installation_street: "Stara",
    customer_data: { contract_address: "Nowa 4, 25-015 Kielce" },
  };
  assert.equal(prefillGrant(client, sale).data.street, "Nowa");
  assert.equal(prefillGrant(client, sale).data.city, "Kielce");
  sale.customer_data.installation_address = "Montażowa 5, 26-026 Bilcza";
  assert.equal(prefillGrant(client, sale).data.city, "Bilcza");
  sale.customer_data.installation_address = "Działka 125, obręb Bilcza";
  const result = prefillGrant(client, sale);
  assert.equal(result.data.street, "");
  assert.equal(result.data.city, "");
  assert.match(result.warnings[0], /jednym polu/);
});
test("kwoty z umowy obsługują przecinki i spacje bez NaN", () => {
  const sale = {
    customer_data: {
      contract_storage_gross_after_discount: "20 000,50",
      contract_inverter_gross_after_discount: "5 000,10",
    },
    offer_snapshot: {
      result: { energyStorage: "Magazyn", inverter: "Falownik" },
    },
  };
  assert.equal(prefillGrant({}, sale).data.storageCost, "25000.6");
  sale.customer_data.contract_storage_gross_after_discount = "do ustalenia";
  assert.equal(prefillGrant({}, sale).data.storageCost, "");
});
test("zmiana zakresu prac przelicza koszt brutto z umowy bez ręcznej kwoty", () => {
  const costs = {
    installationCount: 1,
    storageGross: "20 000,55",
    inverterGross: "5 000,16",
  };
  assert.equal(grantContractCost("set", costs), "25000.71");
  assert.equal(grantContractCost("storage", costs), "20000.55");
  const data = applyGrantContractCost(
    { storageType: "storage", storageCost: "999999" },
    costs,
  );
  assert.equal(data.storageCost, "20000.55");
  assert.equal(
    applyGrantContractCost({ ...data, storageType: "set" }, costs).storageCost,
    "25000.71",
  );
  assert.equal(grantContractCost("set", { ...costs, inverterGross: "" }), "");
  assert.equal(
    grantContractCost("storage", { ...costs, inverterGross: "" }),
    "20000.55",
  );
  assert.equal(
    grantContractCost("set", { ...costs, storageGross: "1.123" }),
    "",
  );
  assert.equal(
    grantContractCost("set", { ...costs, installationCount: 2 }),
    null,
  );
  assert.equal(grantContractCost("storage", null), null);
});
test("listy adresów przenoszą adres z umowy i rozdzielają dom oraz lokal", () => {
  const { source } = prefillGrant(
    {},
    {
      customer_data: {
        contract_address: "Domowa 1/2, 25-015 Kielce",
        installation_address: "Montażowa 3/4, 26-026 Bilcza",
        correspondence_address: "Pocztowa 5, 25-001 Kielce",
        installation_province: "świętokrzyskie",
        installation_county: "kielecki",
        installation_commune: "Morawica",
        contract_storage_gross_after_discount: "12 345,67",
        contract_inverter_gross_after_discount: "5 678,90",
      },
    },
  );
  assert.deepEqual(
    source.addressChoices.map((a) => a.id),
    ["contract", "installation", "correspondence"],
  );
  const installation = source.addressChoices[1];
  assert.equal(installation.location.buildingNumber, "3");
  assert.equal(installation.location.apartmentNumber, "4");
  assert.equal(installation.location.city, "Bilcza");
  assert.equal(installation.location.commune, "Morawica");
  assert.equal(grantContractCost("set", source.contractCosts), "18024.57");
  assert.equal(source.addressChoices[0].location.commune, "");
});
test("ręcznie zmieniony adres usuwa stare szczegóły lokalizacji", () => {
  const updated = editedGrantAddress("Nowa 7/8, 30-001 Kraków");
  assert.equal(updated.street, "Nowa");
  assert.equal(updated.apartmentNumber, "8");
  assert.equal(updated.province, "");
  assert.equal(updated.postOffice, "");
  const unstructured = editedGrantAddress("Działka 125, obręb Bilcza");
  assert.equal(unstructured.buildingNumber, "");
  assert.equal(unstructured.city, "");
});
test("nie przenosi danych drugiego klienta ani terminu planowanego do daty odbioru", () => {
  const r = prefillGrant(
    { full_name: "Jan Test" },
    {
      installation_date: "2026-12-24",
      customer_data: {
        second_client_name: "Anna Test",
        second_client_pesel: "44051401458",
      },
    },
  );
  assert.equal(r.data.identityNumber, "");
  assert.equal(r.data.storageInstallDate, "");
  assert.equal(r.source.plannedInstallationDate, "2026-12-24");
  assert.equal(r.warnings.length, 1);
});
test("kilka instalacji nie wykorzystuje sum zbiorczych", () => {
  const r = prefillGrant(
    {},
    {
      customer_data: { installation_count: 3, contract_storage_gross: 90000 },
      offer_snapshot: {
        result: {
          energyStorage: "Magazyn",
          storageCapacityKwh: 60,
          inverter: "HYB",
        },
      },
    },
  );
  assert.equal(r.data.storageCapacity, "");
  assert.equal(r.data.storageCost, "");
  assert.equal(r.warnings.length, 1);
});
test("brak deklaracji w źródle nie oznacza automatycznej zgody", () => {
  const r = prefillGrant({ full_name: "Jan Nowak" });
  for (const key of [
    "cyberInformed",
    "etsiInformed",
    "selfInstallation",
    "islandMode",
    "emsExternal",
  ])
    assert.equal(r.data[key], "");
});
test("odświeżanie tylko pustych pól nie nadpisuje poprawki użytkownika", () => {
  assert.deepEqual(
    mergeMissingGrantData(
      { city: "Bilcza", ppe: "" },
      { city: "Kielce", ppe: "123" },
    ),
    { city: "Bilcza", ppe: "123" },
  );
});
test("folder używa SID sprzedaży i nigdy danych osobowych", () => {
  assert.equal(
    grantFolderName({ sale_public_id: "SID000128", public_id: 136 }),
    "SID000128",
  );
  assert.equal(grantFolderName({ public_id: 136 }), "SID000136");
  assert.equal(
    grantFolderName({ ...fixture, sale_public_id: "../../Kowalski" }),
    "",
  );
  assert.equal(grantFolderName(fixture), "");
});
test("pakiet zachowuje wszystkie części wzorów poza uzupełnianymi polami", async () => {
  const docs = ["dnsh", "protokol", "pelnomocnictwo"].map((id) => ({
    id,
    bytes: fillGrantTemplate(
      readFileSync(`assets/grants/pme2/${id}.docx`),
      fixture,
    ),
  }));
  mkdirSync("tmp/dotacje/sample", { recursive: true });
  writeFileSync("tmp/dotacje/sample/data.json", JSON.stringify(fixture));
  for (const doc of docs) {
    writeFileSync(`tmp/dotacje/sample/${doc.id}.docx`, doc.bytes);
    const src = unzipSync(
        readFileSync(`assets/grants/pme2/${doc.id}-source.docx`),
      ),
      out = unzipSync(doc.bytes);
    for (const part of Object.keys(src))
      if (part !== "word/document.xml")
        assert.deepEqual(out[part], src[part], `${doc.id}:${part}`);
    const xml = strFromU8(out["word/document.xml"]);
    assert.doesNotMatch(xml, /\{\{/);
    assert.match(xml, /Żółkiewski/);
    assert.match(xml, /Jan/);
  }
});
test("pola nieaktywnego wariantu są puste, znaki XML bezpieczne, dodatkowe numery seryjne zachowane", () => {
  const data = {
    ...fixture,
    storageType: "storage",
    moduleCount: "12",
    storageSerials: Array.from({ length: 12 }, (_, i) => "SN-" + (i + 1)).join(
      "\n",
    ),
    storageModel: "A&B <test>",
  };
  const values = grantDocumentValues(data);
  assert.equal(values.setCost, "");
  assert.equal(values.inverterModel, "");
  assert.equal(values.storageCost, "24000");
  const xml = strFromU8(
    unzipSync(
      fillGrantTemplate(readFileSync("assets/grants/pme2/protokol.docx"), data),
    )["word/document.xml"],
  );
  assert.match(xml, /SN-11/);
  assert.match(xml, /SN-12/);
  assert.match(xml, /A&amp;B &lt;test&gt;/);
  assert.doesNotMatch(xml, /\{\{/);
});
test("ochrona linku musi być jednoznacznie potwierdzona", () => {
  const good = {
    RequiresPassword: true,
    IsActive: true,
    AllowsAnonymousAccess: true,
    IsEditLink: false,
    Url: "https://tenant-my.sharepoint.com/link",
    ShareId: "id",
  };
  assert.equal(
    verifyProtectedLink(good, "https://tenant-my.sharepoint.com").ShareId,
    "id",
  );
  for (const patch of [
    { RequiresPassword: false },
    { RequiresPassword: undefined },
    { IsEditLink: true },
    { IsActive: false },
    { Url: "https://evil.example/link" },
  ])
    assert.throws(() =>
      verifyProtectedLink(
        { ...good, ...patch },
        "https://tenant-my.sharepoint.com",
      ),
    );
});
test("hasło i link szyfrowane, związane z konkretną sprawą", () => {
  const secret = {
      password: grantPassword(),
      url: "https://tenant-my.sharepoint.com/link",
    },
    encrypted = encryptGrantSecret(secret, "case1");
  assert.ok(!encrypted.includes(secret.password));
  assert.deepEqual(decryptGrantSecret(encrypted, "case1"), secret);
  assert.throws(() => decryptGrantSecret(encrypted, "case2"));
  assert.notEqual(grantPassword(), grantPassword());
  for (let i = 0; i < 1000; i++) {
    const password = grantPassword();
    assert.match(password, /^[A-Za-z0-9]{8}$/);
    assert.match(password, /[a-z]/);
    assert.match(password, /[A-Z]/);
    assert.match(password, /[0-9]/);
  }
});
function transport(initial = { email: "new", sms: "new" }, failChannel = null) {
  const state = { ...initial },
    calls = [];
  return {
    state,
    calls,
    options: {
      state,
      claim: async (c) => {
        if (state[c] !== "new") return false;
        state[c] = "pending";
        return true;
      },
      send: async (c) => {
        calls.push(c);
        if (c === failChannel) throw Error();
        return "receipt";
      },
      sent: async (c) => {
        state[c] = "sent";
      },
      uncertain: async (c) => {
        state[c] = "uncertain";
      },
    },
  };
}
test("powtórne kliknięcie nie wysyła ponownie maila ani SMS", async () => {
  const t = transport();
  await deliverGrantOnce(t.options);
  await deliverGrantOnce(t.options);
  assert.deepEqual(t.calls, ["email", "sms"]);
});
test("portal wysyła tylko e-mail; kod SMS jest zamawiany przez klienta", async () => {
  const t = transport();
  await deliverGrantOnce({...t.options, channels:["email"]});
  await deliverGrantOnce({...t.options, channels:["email"]});
  assert.deepEqual(t.calls,["email"]);
  assert.equal(t.state.sms,"new");
});
test("równoległe wysyłki mają tylko jednego zwycięzcę", async () => {
  const t = transport();
  await Promise.allSettled([
    deliverGrantOnce(t.options),
    deliverGrantOnce(t.options),
  ]);
  assert.deepEqual(t.calls, ["email", "sms"]);
});
test("brak potwierdzenia po wysłaniu blokuje ponowienie", async () => {
  const t = transport(undefined, "sms");
  await assert.rejects(deliverGrantOnce(t.options));
  assert.equal(t.state.email, "sent");
  assert.equal(t.state.sms, "uncertain");
  await assert.rejects(deliverGrantOnce(t.options));
  assert.deepEqual(t.calls, ["email", "sms"]);
});
test("wznowienie przed wysłaniem SMS nie duplikuje maila", async () => {
  const t = transport({ email: "sent", sms: "new" });
  await deliverGrantOnce(t.options);
  assert.deepEqual(t.calls, ["sms"]);
});

test("dokumenty powstają bezpośrednio jako PDF", async () => {
  const docs = await generateGrantDocuments(fixture);
  mkdirSync("tmp/dotacje/pdf-sample", { recursive: true });
  for (const doc of docs) {
    assert.equal(doc.mimeType, "application/pdf");
    assert(doc.fileName.endsWith(".pdf"));
    assert.equal(doc.bytes.subarray(0, 5).toString(), "%PDF-");
    writeFileSync(`tmp/dotacje/pdf-sample/${doc.fileName}`, doc.bytes);
  }
});

test("dane wykonawcy są stałe także dla wcześniej zapisanych spraw", () => {
  const data = normalizeGrantData({
    ...fixture,
    contractorName: "Inna firma",
    contractorAddress: "Złota 23/11",
    contractorNip: "1234567890",
  });
  assert.equal(
    data.contractorName,
    "IDEASOL SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ",
  );
  assert.equal(data.contractorAddress, "ZŁOTA 23/101, 25-015 KIELCE");
  assert.equal(data.contractorNip, "9592095104");
});
test("PDF obsługuje trzydzieści modułów i montaż samodzielny", async () => {
  const { PDFDocument, PDFName, PDFRawStream } = await import("pdf-lib");
  for (const storageType of ["set", "storage"]) {
    const data = {
      ...fixture,
      storageType,
      moduleCount: "30",
      storageSerials: Array.from(
        { length: 30 },
        (_, i) => `MODUL-${String(i + 1).padStart(2, "0")}`,
      ).join("\n"),
      heatIncluded: "yes",
      heatType: "7",
      heatCost: "5000",
      heatCapacity: "250",
      heatPower: "2",
      heatClass: "A+",
      heatManufacturer: "Producent ciepła",
      heatCountry: "Polska",
      heatModel: "CWU-250",
      heatSerial: "CIEPLO-001",
      heatInstallDate: "2026-11-16",
      heatAutoconsumption: "yes",
      islandMode: "no",
      emsInverter: "no",
      emsController: "yes",
      emsExternal: "yes",
      emsManufacturer: "Sterownik",
      emsName: "Sterowanie domem",
      cyberInformed: "no",
      etsiInformed: "no",
    };
    const docs = await generateGrantDocuments(data);
    const protocol = docs.find((d) => d.id === "protokol");
    writeFileSync(
      `tmp/dotacje/pdf-sample/protokol-${storageType}-30.pdf`,
      protocol.bytes,
    );
    const pdf = await PDFDocument.load(protocol.bytes);
    assert(pdf.getPageCount() >= 7);
    const images = pdf.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .filter(
        (object) =>
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of("Subtype"))?.toString() === "/Image",
      );
    assert(
      images.some(
        (image) => image.dict.get(PDFName.of("Width"))?.toString() === "504",
      ),
    );
    assert(
      images.some(
        (image) => image.dict.get(PDFName.of("Width"))?.toString() === "508",
      ),
    );
    if (storageType === "storage") {
      const heatOnly = await generateGrantDocuments({
        ...data,
        storageType: "none",
      });
      writeFileSync(
        "tmp/dotacje/pdf-sample/protokol-heat-only.pdf",
        heatOnly.find((d) => d.id === "protokol").bytes,
      );
    }
  }
  const docs = await generateGrantDocuments({
    ...fixture,
    selfInstallation: "yes",
  });
  const selfPdf = await PDFDocument.load(
    docs.find((d) => d.id === "protokol").bytes,
  );
  for (const [, object] of selfPdf.context.enumerateIndirectObjects()) {
    if (
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of("Subtype"))?.toString() === "/Image"
    )
      assert(
        !["504", "508"].includes(
          object.dict.get(PDFName.of("Width"))?.toString(),
        ),
      );
  }

  writeFileSync(
    "tmp/dotacje/pdf-sample/protokol-self.pdf",
    docs.find((d) => d.id === "protokol").bytes,
  );
});
test("za długie wartości zatrzymują generowanie zamiast wychodzić poza pole", async () => {
  await assert.rejects(
    generateGrantDocuments({ ...fixture, storageModel: "X".repeat(100) }),
    /czytelnie zmieściła/,
  );
});

test("OneDrive diagnostics expose only status and a safe provider code", async () => {
  const { oneDriveError } = await import("../lib/grants/onedrive.ts");
  const warn = console.warn;
  const logs = [];
  console.warn = (...args) => logs.push(args.join(" "));
  try {
    const error = await oneDriveError(
      new Response(
        JSON.stringify({
          error: {
            code: "accessDenied",
            message: "SECRET_CLIENT_DATA",
            innerError: { token: "SECRET_TOKEN" },
          },
        }),
        { status: 403 },
      ),
      "create-folder",
      "Nie udało się utworzyć folderu.",
    );
    assert.match(error.message, /403, accessDenied/);
    assert(!JSON.stringify(logs).includes("SECRET"));
    const malformed = await oneDriveError(
      new Response(
        JSON.stringify({
          error: {
            code: "https://private.example/secret",
          },
        }),
        { status: 400 },
      ),
      "create-folder",
      "Błąd",
    );
    assert.match(malformed.message, /unknown/);
    assert(!JSON.stringify(logs).includes("private.example"));
  } finally {
    console.warn = warn;
  }
});

test("OneDrive writes use the connected account, matching SharePoint protection", async () => {
  const { GrantOneDrive } = await import("../lib/grants/onedrive.ts");
  const previousFetch = globalThis.fetch;
  const previousRoot = process.env.GRANTS_ONEDRIVE_ROOT_URL;
  const previousRefresh = process.env.GRANTS_SHAREPOINT_REFRESH_TOKEN;
  process.env.GRANTS_ONEDRIVE_ROOT_URL =
    "https://example-my.sharepoint.com/:f:/test";
  process.env.GRANTS_SHAREPOINT_REFRESH_TOKEN = "fixture-refresh";
  const resources = [];
  let created = false;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://login.microsoftonline.com/")) {
      assert.equal(init.body.get("grant_type"), "refresh_token");
      assert.equal(init.body.get("refresh_token"), "fixture-refresh");
      const scope = init.body.get("scope");
      resources.push(scope);
      return Response.json({
        access_token: scope.startsWith("https://graph.microsoft.com/")
          ? "graph-user-token"
          : "sharepoint-user-token",
      });
    }
    assert.equal(init.headers.Authorization, "Bearer graph-user-token");
    if (String(url).endsWith("/permissions"))
      return Response.json({ value: [] });
    if (String(url).includes("/shares/"))
      return Response.json({
        id: "root",
        name: "PME2",
        folder: {},
        parentReference: { driveId: "drive" },
      });
    assert.equal(
      String(url),
      "https://graph.microsoft.com/v1.0/drives/drive/items/root/children",
    );
    assert.equal(init.method, "POST");
    assert.equal(JSON.parse(init.body).name, "_CRM-PME2-test-fixture");
    created = true;
    return Response.json(
      { id: "test", name: "_CRM-PME2-test-fixture", folder: {} },
      { status: 201 },
    );
  };
  try {
    const drive = await GrantOneDrive.connect("fixture-refresh");
    await drive.createFolder("test-fixture");
    assert(created);
    assert.deepEqual(resources.sort(), [
      "https://example-my.sharepoint.com/AllSites.FullControl",
      "https://graph.microsoft.com/Files.ReadWrite.All https://graph.microsoft.com/User.Read",
    ]);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of [
      ["GRANTS_ONEDRIVE_ROOT_URL", previousRoot],
      ["GRANTS_SHAREPOINT_REFRESH_TOKEN", previousRefresh],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OneDrive sprawdza rozszerzone uprawnienia i odrzuca drugi publiczny link", async () => {
  const { GrantOneDrive } = await import("../lib/grants/onedrive.ts");
  const originalFetch = globalThis.fetch;
  const originalRoot = process.env.GRANTS_ONEDRIVE_ROOT_URL;
  const origin = "https://example-my.sharepoint.com";
  process.env.GRANTS_ONEDRIVE_ROOT_URL = `${origin}/:f:/test`;
  const link = {
    RequiresPassword: true,
    IsActive: true,
    AllowsAnonymousAccess: true,
    IsEditLink: false,
    Url: `${origin}/:f:/protected`,
    ShareId: "protected-link",
  };
  let extra = false,
    publicRoot = false,
    wrongParent = false,
    isolation = false,
    shared = false,
    replacing = false,
    retired = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "login.microsoftonline.com")
      return Response.json({ access_token: "fixture" });
    if (url.hostname === "graph.microsoft.com") {
      if (url.pathname.endsWith("/items/test/permissions/old-permission")) {
        assert.equal(init.method, "DELETE");
        retired = true;
        shared = false;
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/items/test/permissions"))
        return Response.json({
          value: [
            {
              id: "old-permission",
              link: { scope: "anonymous", type: "view", webUrl: link.Url },
            },
          ],
        });
      if (url.pathname.endsWith("/permissions"))
        return Response.json({
          value: publicRoot ? [{ link: { scope: "anonymous" } }] : [],
        });
      if (url.pathname.includes("/shares/"))
        return Response.json({
          id: "root",
          name: "PME2",
          folder: {},
          parentReference: { driveId: "drive" },
        });
      return Response.json({
        id: "test",
        name: "_CRM-PME2-test-fixture",
        folder: {},
        parentReference: {
          driveId: "drive",
          id: wrongParent ? "sibling" : "root",
        },
        sharepointIds: {
          siteUrl: `${origin}/personal/test`,
          listId: "00000000-0000-4000-8000-000000000001",
          listItemId: "1",
        },
      });
    }
    if (url.pathname.includes("breakroleinheritance")) {
      isolation = true;
      return new Response(null, { status: 204 });
    }
    if (url.searchParams.get("$select") === "HasUniqueRoleAssignments")
      return Response.json({ HasUniqueRoleAssignments: isolation });
    if (url.pathname.endsWith("/ShareLink")) {
      assert(isolation);
      if (replacing) {
        assert(retired);
        assert.equal(shared, false);
        link.ShareId = "replacement-link";
        link.Url = `${origin}/:f:/replacement`;
      }
      const settings = JSON.parse(init.body).request.settings;
      assert.equal(settings.password, "Ab1234xy");
      assert.equal(settings.updatePassword, true);
      shared = true;
      return Response.json({ sharingLinkInfo: link });
    }
    assert(url.pathname.endsWith("/GetSharingInformation"));
    assert.equal(url.searchParams.get("$expand"), "permissionsInformation");
    return Response.json({
      permissionsInformation: {
        links: [
          ...(shared ? [{ linkDetails: link }] : []),
          ...(extra
            ? [
                {
                  linkDetails: {
                    ...link,
                    ShareId: "other-public-link",
                    RequiresPassword: false,
                  },
                },
              ]
            : []),
        ],
      },
    });
  };
  try {
    const drive = await GrantOneDrive.connect("fixture-refresh");
    assert.deepEqual(await drive.protect("test", "Ab1234xy"), {
      url: link.Url,
      linkId: link.ShareId,
    });
    replacing = true;
    const previousLinkId = link.ShareId;
    const replacement = await drive.changeProtectedPassword(
      "test",
      previousLinkId,
      "Ab1234xy",
    );
    assert.notEqual(replacement.linkId, previousLinkId);
    assert(retired);
    extra = true;
    await assert.rejects(
      () => drive.verify("test", link.ShareId),
      /dodatkowy link publiczny/,
    );
    extra = false;
    publicRoot = true;
    await assert.rejects(
      () => drive.verify("test", link.ShareId),
      /ma link publiczny/,
    );
    publicRoot = false;
    wrongParent = true;
    await assert.rejects(
      () => drive.verify("test", link.ShareId),
      /bezpośrednio/,
    );
    wrongParent = false;
    isolation = false;
    await assert.rejects(
      () => drive.verify("test", link.ShareId),
      /odziedziczył/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalRoot === undefined) delete process.env.GRANTS_ONEDRIVE_ROOT_URL;
    else process.env.GRANTS_ONEDRIVE_ROOT_URL = originalRoot;
  }
});

test("ręczna korekta kosztu przetrwa zapis, ponowne pobranie umowy i zmianę zakresu", () => {
  const data = normalizeGrantData({
    ...fixture,
    storageCost: "19345,67",
    storageCostMode: "manual",
  });
  const costs = {
    installationCount: 1,
    storageGross: "20000",
    inverterGross: "5000",
  };
  assert.equal(applyGrantContractCost(data, costs).storageCost, "19345,67");
  assert.equal(
    applyGrantContractCost(
      normalizeGrantData(JSON.parse(JSON.stringify(data))),
      { ...costs, storageGross: "" },
    ).storageCost,
    "19345,67",
  );
  assert.equal(
    applyGrantContractCost({ ...data, storageType: "set" }, costs).storageCost,
    "19345,67",
  );
  assert.equal(
    applyGrantContractCost(
      { ...data, storageCostMode: "contract", storageType: "set" },
      costs,
    ).storageCost,
    "25000",
  );
  assert(
    hasGrantDataChanges(fixture, { ...fixture, storageCostMode: "manual" }),
  );
  for (const storageCost of ["-1", "0", "NaN", "123.456"])
    assert(validateGrantData({ ...data, storageCost }).storageCost);
  assert(!validateGrantData(data).storageCost);
  assert(
    validateGrantData({ ...data, storageCostMode: "other" }).storageCostMode,
  );
});
test("kreator kieruje do właściwego kroku i ignoruje pola nieaktywnego zakresu", async () => {
  const { grantStepForField, grantStepErrors } = await import(
    "../lib/grants/wizard.ts"
  );
  assert.equal(grantStepForField("storageCost"), 3);
  assert.equal(grantStepForField("connectionDate"), 2);
  assert.equal(grantStepForField("attorneyId"), 4);
  assert.deepEqual(grantStepErrors(normalizeGrantData({}), 0), {});
  assert.deepEqual(grantStepErrors({ ...fixture, bankAccount: "" }, 1), {});
  assert.ok(
    grantStepErrors({ ...fixture, bankAccount: "123" }, 1).bankAccount,
  );
  assert.ok(
    grantStepErrors({ ...fixture, bankAccount: "", firstName: "" }, 1).firstName,
  );
  const errors = grantStepErrors(
    { ...fixture, storageType: "storage", inverterModel: "", storageCost: "" },
    3,
  );
  assert(errors.storageCost);
  assert(!errors.inverterModel);
  assert(!errors.firstName);
});
test("OCR nie proponuje zaliczek, walut obcych ani niejednoznacznych kwot", async () => {
  const { invoiceAmounts, invoiceEligibleCost } = await import(
    "../lib/grants/invoice-amounts.ts"
  );
  const raw = {
    documentType: "final",
    currency: "PLN",
    unambiguous: true,
    storageGross: "20 000,55",
    inverterGross: "5000.16",
    invoiceNumber: "F/1",
    evidence: "str. 1",
    notes: "",
  };
  const result = invoiceAmounts(raw, "doc-1");
  assert.equal(invoiceEligibleCost(result, "set"), "25000.71");
  assert.equal(invoiceEligibleCost(result, "storage"), "20000.55");
  for (const change of [
    { documentType: "advance" },
    { currency: "EUR" },
    { unambiguous: false },
    { unambiguous: "true" },
  ])
    assert.equal(
      invoiceEligibleCost(invoiceAmounts({ ...raw, ...change }, "doc"), "set"),
      "",
    );
  for (const storageGross of [
    "-100",
    "0",
    "2.345",
    "1e8",
    null,
    20000,
    "99999999999",
  ])
    assert.equal(
      invoiceAmounts({ ...raw, storageGross }, "doc").storageGross,
      "",
    );
  assert.equal(
    invoiceEligibleCost(
      invoiceAmounts({ ...raw, inverterGross: null }, "doc"),
      "set",
    ),
    "",
  );
  assert.equal(
    invoiceEligibleCost(
      invoiceAmounts({ ...raw, inverterGross: null }, "doc"),
      "storage",
    ),
    "20000.55",
  );
});

test("OCR sends only the saved PDF, disables response storage and fails closed on incomplete output", async () => {
  const { readInvoiceAmounts } = await import("../lib/grants/invoice-ocr.ts");
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "local-test-key";
  let mode = "completed";
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const request = JSON.parse(init.body);
    assert.equal(request.store, false);
    assert.equal(request.text.format.strict, true);
    assert.equal(request.input[0].content[1].type, "input_file");
    assert.equal(
      request.input[0].content[1].file_data,
      "data:application/pdf;base64,cGRmLXRlc3Q=",
    );
    return Response.json({
      id: "local-test",
      object: "response",
      status: mode,
      output: [
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                storageGross: "1000",
                inverterGross: null,
              }),
            },
          ],
        },
      ],
    });
  };
  try {
    assert.deepEqual(await readInvoiceAmounts(Buffer.from("pdf-test")), {
      storageGross: "1000",
      inverterGross: null,
    });
    mode = "incomplete";
    await assert.rejects(
      () => readInvoiceAmounts(Buffer.from("pdf-test")),
      (e) => e.status === 503,
    );
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
  }
});

test("brak OSD od klienta nie blokuje kolejnego kroku, ale nie pozwala generować niekompletnych dokumentów", async () => {
  const { grantStepErrors } = await import("../lib/grants/wizard.ts");
  const data = { ...fixture, osdName: "", ppe: "", connectionDate: "" };
  assert.deepEqual(grantStepErrors(data, 2), {});
  const draft = { ...fixture, workflowMode: "signatures", connectionDate: "" };
  assert.deepEqual(grantStepErrors(draft, 2), {});
  assert.ok(validateGrantData(draft).connectionDate);
  const collection = normalizeGrantData({ workflowMode: "collection" });
  for (const step of [1, 2, 3, 4]) assert.deepEqual(grantStepErrors(collection, step), {});
  assert.ok(validateGrantData(data).osdName);
  assert.ok(validateGrantData(data).ppe);
  assert.ok(validateGrantData(data).connectionDate);
  assert.ok(
    grantStepErrors({ ...data, connectionDate: "2026-02-31" }, 2)
      .connectionDate,
  );
  assert.ok(
    grantStepErrors({ ...data, postalCode: "" }, 2).postalCode,
  );
  assert.ok(grantStepErrors({ ...data, firstName: "" }, 1).firstName);
  assert.deepEqual(validateGrantData(data, false), {});
});

test("cel wysyłki jest jawny, zachowany przy zapisie i uwzględniony w zmianach danych", () => {
  const empty = normalizeGrantData({});
  assert.equal(empty.workflowMode, "");
  assert.equal(normalizeGrantData({ workflowMode: "unexpected" }).workflowMode, "");
  for (const mode of ["collection", "signatures"]) {
    const selected = normalizeGrantData({ ...empty, workflowMode: mode });
    assert.equal(selected.workflowMode, mode);
    assert.equal(hasGrantDataChanges(empty, selected), true);
    assert.equal(hasGrantDataChanges(selected, normalizeGrantData(selected)), false);
  }
});
