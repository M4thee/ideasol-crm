import test from "node:test";
import assert from "node:assert/strict";
import { compareUsers } from "../components/admin/users/types.ts";

const users = [
  ["Usunięty Adam", false],
  ["Adam Żuk", true],
  ["Anna Nowak", true],
  ["Bruno Łuczak", true],
  ["Piotr Kowalski", false],
  ["Zofia Anna Lato", true],
  ["Adam Nowak", true],
  ["Biuro", true],
  ["  Elżbieta  Lis-Zając  ", true],
].map(([display_name, is_active], user_number) => ({
  display_name,
  is_active,
  user_number,
  role: "seller",
}));

test("Users are ordered by Polish surname, then given name; disabled accounts stay last", () => {
  const sort = { key: "surname", direction: "asc" };
  const ids = [...users]
    .sort((a, b) => compareUsers(a, b, sort))
    .map((u) => u.user_number);
  assert.deepEqual(ids, [7, 5, 8, 3, 6, 2, 1, 0, 4]);
});

test("Status stays first for every sort direction, including filtered results", () => {
  for (const key of ["surname", "display_name", "role", "user_number"]) {
    for (const direction of ["asc", "desc"]) {
      const result = users
        .filter((u) => u.display_name.includes("Adam"))
        .sort((a, b) => compareUsers(a, b, { key, direction }));
      assert.deepEqual(
        result.map((u) => u.is_active),
        [true, true, false],
      );
    }
  }
});
