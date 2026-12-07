/**
 * Zod validation for `plugin-manifest.json`. Ported from cloud-portal, with
 * `portal.nav/project` / `portal.card/project-home` dropped (see `types.ts`);
 * `portal.page/project` itself is kept, with two optional properties added
 * (`label`, `icon`) that shape the project nav entry for its index page.
 *
 * Contract rules enforced here:
 * - Known extension types (`portal.nav/platform`, `portal.page/platform`,
 *   `portal.page/project`) are strictly validated.
 * - Unknown extension types are *tolerated*, not fatal: they parse through a
 *   permissive shape and are reported so the caller can record a status note.
 * - Every `$codeRef` on a known extension must reference a declared
 *   `exposedModule`.
 * - A `portal.nav/platform` extension's optional `items` are flat page links
 *   (`path`, relative to the mount) with ids unique within the entry.
 */
import {
  EXTENSION_NAV_PLATFORM,
  EXTENSION_PAGE_PLATFORM,
  EXTENSION_PAGE_PROJECT,
  EXTENSION_PAGE_SERVICE,
  EXTENSION_RESOURCE_PLATFORM,
  KNOWN_EXTENSION_TYPES,
  type PluginManifest,
} from './types';
import { z } from 'zod';

const permissionSchema = z.object({
  group: z.string(),
  resource: z.string(),
  verb: z.string(),
});

const requirementsSchema = z
  .object({
    permissions: z.array(permissionSchema).optional(),
  })
  .optional();

const codeRefSchema = z.object({
  $codeRef: z.string().min(1),
});

/**
 * One page link in a `portal.nav/platform` extension's `items`: a child of the
 * entry's collapsible row in the Operations rail. `path` is relative to the
 * mount; `""` is the mount root.
 */
const navPlatformItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().min(1).optional(),
  order: z.number().optional(),
  path: z.string(),
});

const navPlatformExtensionSchema = z.object({
  type: z.literal(EXTENSION_NAV_PLATFORM),
  properties: z
    .object({
      id: z.string().min(1),
      title: z.string().min(1),
      icon: z.string().min(1),
      path: z.string(),
      order: z.number().optional(),
      items: z.array(navPlatformItemSchema).optional(),
    })
    .superRefine((properties, ctx) => {
      const ids = (properties.items ?? []).map((item) => item.id);
      ids.forEach((id, index) => {
        if (ids.indexOf(id) !== index) {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index, 'id'],
            message: `duplicate sub-nav item id "${id}"`,
          });
        }
      });
    }),
  requirements: requirementsSchema,
});

const pagePlatformExtensionSchema = z.object({
  type: z.literal(EXTENSION_PAGE_PLATFORM),
  properties: z.object({
    path: z.string(),
    component: codeRefSchema,
  }),
  requirements: requirementsSchema,
});

const pageProjectExtensionSchema = z.object({
  type: z.literal(EXTENSION_PAGE_PROJECT),
  properties: z.object({
    path: z.string(),
    component: codeRefSchema,
    // Project nav entry shape; only read on the index page (see types.ts).
    label: z.string().min(1).optional(),
    icon: z.string().min(1).optional(),
  }),
  requirements: requirementsSchema,
});

const pageServiceExtensionSchema = z.object({
  type: z.literal(EXTENSION_PAGE_SERVICE),
  properties: z.object({
    label: z.string().min(1),
    path: z.string(),
    component: codeRefSchema,
  }),
  requirements: requirementsSchema,
});

const resourcePlatformExtensionSchema = z.object({
  type: z.literal(EXTENSION_RESOURCE_PLATFORM),
  properties: z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    label: z.string().min(1),
    icon: z.string().min(1).optional(),
    searchTarget: z.object({
      group: z.string().min(1),
      version: z.string().min(1),
      kind: z.string().min(1),
    }),
    nameField: z.string().min(1).optional(),
  }),
  requirements: requirementsSchema,
});

/**
 * Catch-all for extension types the host doesn't recognize. It refuses *known*
 * types so a malformed known extension fails its own strict schema instead of
 * silently degrading into this permissive one.
 */
const unknownExtensionSchema = z.object({
  type: z
    .string()
    .min(1)
    .refine((t) => !(KNOWN_EXTENSION_TYPES as readonly string[]).includes(t), {
      message: 'handled by a specific extension schema',
    }),
  properties: z.record(z.string(), z.unknown()).optional(),
  requirements: requirementsSchema,
});

const extensionSchema = z.union([
  navPlatformExtensionSchema,
  pagePlatformExtensionSchema,
  pageProjectExtensionSchema,
  pageServiceExtensionSchema,
  resourcePlatformExtensionSchema,
  unknownExtensionSchema,
]);

export const manifestSchema = z
  .object({
    name: z.string().min(1),
    version: z.string().min(1),
    sdk: z.object({
      name: z.string().min(1),
      range: z.string().min(1),
    }),
    remoteEntry: z.string().min(1),
    exposedModules: z.record(z.string(), z.string()),
    extensions: z.array(extensionSchema),
  })
  .superRefine((manifest, ctx) => {
    const modules = new Set(Object.keys(manifest.exposedModules));

    manifest.extensions.forEach((ext, index) => {
      // Only enforce $codeRef resolution for known extension types the host
      // actually renders; unknown extensions are recorded, never rendered.
      if (!(KNOWN_EXTENSION_TYPES as readonly string[]).includes(ext.type)) return;

      const component = (ext.properties as { component?: { $codeRef?: string } } | undefined)
        ?.component;
      const ref = component?.$codeRef;
      if (!ref) return;

      // `$codeRef` may be "Module" or "Module.exportName"; only the module part
      // must resolve against exposedModules.
      const moduleName = ref.split('.')[0];
      if (!modules.has(moduleName)) {
        ctx.addIssue({
          code: 'custom',
          path: ['extensions', index, 'properties', 'component', '$codeRef'],
          message: `$codeRef "${ref}" references unknown exposedModule "${moduleName}"`,
        });
      }
    });
  });

/** Result of validating a manifest: a discriminated success/failure union. */
export type ManifestValidationResult =
  | { valid: true; manifest: PluginManifest; unknownExtensionTypes: string[] }
  | { valid: false; errors: string[] };

/**
 * Validates arbitrary parsed JSON against the manifest contract.
 *
 * On success, also reports the distinct unknown extension types encountered so
 * the registry can surface them as a non-fatal status note.
 */
export function validateManifest(raw: unknown): ManifestValidationResult {
  const result = manifestSchema.safeParse(raw);

  if (!result.success) {
    const errors = result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    return { valid: false, errors };
  }

  const manifest = result.data as PluginManifest;
  const unknownExtensionTypes = [
    ...new Set(
      manifest.extensions
        .map((ext) => ext.type)
        .filter((type) => !(KNOWN_EXTENSION_TYPES as readonly string[]).includes(type))
    ),
  ];

  return { valid: true, manifest, unknownExtensionTypes };
}
