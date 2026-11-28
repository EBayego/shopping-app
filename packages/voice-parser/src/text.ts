export function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .replace(/(\d)\s+(?:coma|punto)\s+(\d)/g, "$1,$2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/[^a-z0-9.,]+/g, " ")
    .replace(/(?<!\d)[.,]|[.,](?!\d)/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}
