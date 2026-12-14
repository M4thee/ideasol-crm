const id = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const path = new RegExp(`^/sales/${id}/montaz/${id}/${id}/${id}$`);
export function isQuestionPath(value: string | null): value is string {
  return !!value && path.test(value);
}
