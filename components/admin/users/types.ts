export const ROLES = ["owner", "admin", "manager", "seller", "cc"] as const;
export const STICKY_NOTE_COLORS = [
  ["yellow", "Żółty", "#fff2a8"],
  ["mint", "Miętowy", "#ccebdc"],
  ["blue", "Niebieski", "#cdebf7"],
  ["pink", "Różowy", "#ffd7df"],
  ["lavender", "Lawendowy", "#e8ddff"],
  ["peach", "Brzoskwiniowy", "#ffd8b8"],
  ["coral", "Koralowy", "#ffc9c2"],
  ["aqua", "Turkusowy", "#c8f0ee"],
  ["sage", "Szałwiowy", "#dce8c5"],
  ["lilac", "Liliowy", "#f0d6f2"],
  ["apricot", "Morelowy", "#ffe2a8"],
  ["stone", "Kamienny", "#e8e3dc"],
] as const;
export type StickyNoteColor = (typeof STICKY_NOTE_COLORS)[number][0];

export type Role = (typeof ROLES)[number];

export type Profile = {
  id: string;
  user_number: number;
  display_name: string | null;
  email: string | null;
  role: Role;
  manager_id: string | null;
  is_active?: boolean;
  hidden_from_assignment?: boolean | null;
  realization_access: boolean;
  sms_access: boolean;
  ideasign_prepare_access: boolean;
  ideasign_send_access: boolean;
  custom_mode_access: boolean;
  arimr_calculator_access: boolean;
  accounting_access: import("@/lib/accounting/model").Access;
  grants_access: boolean;
  grants_view_access: boolean;
  incognito_sales_access: boolean;
  ideasol_access: boolean;
  ideatermo_access: boolean;
  sticky_note_color: StickyNoteColor;
};

export type NewUser = Pick<
  Profile,
  "role" | "ideasol_access" | "ideatermo_access"
> & {
  display_name: string;
  email: string;
  password: string;
  manager_id: string;
};
export type UserSort = {
  key: "surname" | "user_number" | "display_name" | "role";
  direction: "asc" | "desc";
};

export const ROLE_NAMES: Record<Role, string> = {
  owner: "Właściciel",
  admin: "Administrator",
  manager: "Manager",
  seller: "Handlowiec",
  cc: "Call Center",
};

const polishNames = new Intl.Collator("pl", { sensitivity: "base" });

function surname(name: string) {
  return name.split(/\s+/).at(-1) ?? "";
}

export function compareUsers(a: Profile, b: Profile, sort: UserSort) {
  const status = Number(a.is_active === false) - Number(b.is_active === false);
  if (status) return status;

  const direction = sort.direction === "asc" ? 1 : -1;
  if (sort.key === "user_number")
    return (a.user_number - b.user_number) * direction;

  const nameA = a.display_name?.trim() || a.email || "";
  const nameB = b.display_name?.trim() || b.email || "";
  const bySurname = polishNames.compare(surname(nameA), surname(nameB));
  const byName = polishNames.compare(nameA, nameB);
  const primary =
    sort.key === "role"
      ? polishNames.compare(ROLE_NAMES[a.role], ROLE_NAMES[b.role])
      : sort.key === "display_name"
        ? byName
        : bySurname;
  return (
    (primary || bySurname || byName || a.user_number - b.user_number) *
    direction
  );
}
