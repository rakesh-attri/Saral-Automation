import { BrowserPermissionsSchema, type BrowserPermissions } from '@saral/model';
import { loadFile, saveFile } from '@saral/model/node';

const PROJECT = 'saral.project.yaml';

/** The project's Browser permissions with the defaults filled in (notifications blocked). */
export async function readBrowserPermissions(root: string): Promise<BrowserPermissions> {
  const project = await loadFile(root, PROJECT, 'project');
  return BrowserPermissionsSchema.parse(project.browser.permissions ?? {});
}

/** Saves `browser.permissions` into saral.project.yaml (validated). */
export async function saveBrowserPermissions(
  root: string,
  input: BrowserPermissions,
): Promise<BrowserPermissions> {
  const permissions = BrowserPermissionsSchema.parse(input);
  const project = await loadFile(root, PROJECT, 'project');
  project.browser = { ...project.browser, permissions };
  await saveFile(root, PROJECT, 'project', project);
  return permissions;
}
