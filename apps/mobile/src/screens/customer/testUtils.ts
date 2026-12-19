import type { TestInstance } from 'test-renderer';

export function treeText(node: TestInstance): string {
  return node.children.map((child) => (typeof child === 'string' ? child : treeText(child))).join('');
}

export function byTestId(root: TestInstance, id: string): TestInstance | undefined {
  return root.queryAll((node) => node.props.testID === id)[0];
}
