export function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const value = root.querySelector(selector);
  if (!value) throw new Error(`missing element: ${selector}`);
  return value as T;
}
