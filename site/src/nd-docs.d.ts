declare module "virtual:nd-docs" {
  const docs: Record<string, { text: string; default?: string }>;
  export default docs;
}
