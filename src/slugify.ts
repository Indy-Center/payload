/** "Example Tools & Co." becomes "example-tools-co"; "Café" becomes "cafe". */
export const slugify = (text: string) =>
  text
    .normalize('NFKD')
    // The accents NFKD split off their letters
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
