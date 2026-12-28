import { randomUUID } from 'node:crypto';
import type { v2 as Cloud } from 'cloudinary';

// Public ID prefix, not a display folder: works in both Cloudinary folder modes.
const prefix = 'dev_scan_review/mcv-preview/';
const safeName = /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/;
const issued = /^dev_scan_review\/mcv-preview\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function deny(): never { throw new Error('Development image storage operation refused'); }

export function imageBoundary(sdk: typeof Cloud, env: NodeJS.ProcessEnv = process.env): typeof Cloud {
  if (env.NODE_ENV === 'production' && (env.REPLIT_DEPLOYMENT === '1' || env.MCV_PREVIEW_ROLES !== 'true')) return sdk;
  function check() {
    if (env.NODE_ENV !== 'development' || env.REPLIT_DEPLOYMENT) deny();
    const cfg = sdk.config();
    if (!cfg || !/^[\w-]+$/.test(cfg.cloud_name ?? '') || !cfg.api_key || !cfg.api_secret) deny();
  }
  // Only expose the operations the application actually uses. Never forward
  // provider overrides, folder controls, moves, bulk operations or callbacks.
  return {
    config: () => sdk.config(),
    url: sdk.url.bind(sdk),
    api: { ping: () => { check(); return sdk.api.ping(); } },
    uploader: {
      async upload(source: string, options: Record<string, unknown> = {}) {
        check();
        for (const key of Object.keys(options)) {
          if (!['folder','public_id','resource_type','overwrite','transformation','timeout'].includes(key)) deny();
        }
        for (const value of [options.folder,options.public_id]) {
          if (value !== undefined && (typeof value !== 'string' || !safeName.test(value))) deny();
        }
        // Folder names are legacy application intents, never destinations. A
        // path supplied as a public ID is not a new immutable upload request.
        if (typeof options.public_id === 'string' && options.public_id.includes('/') &&
            !/^upcoming-sets\/[a-f0-9]{64}$/.test(options.public_id)) deny();
        if (options.overwrite !== undefined && options.overwrite !== false) deny();
        if (options.resource_type !== undefined && options.resource_type !== 'image') deny();
        const id = prefix + randomUUID();
        const result = await sdk.uploader.upload(source, {
          public_id: id, overwrite: false, resource_type: 'image',
          transformation: options.transformation as any,
          ...(typeof options.timeout === 'number' ? {timeout: options.timeout} : {}),
        });
        if (result.public_id !== id || result.existing || !result.secure_url?.startsWith('https://')) deny();
        return result;
      },
      async destroy(id: string) {
        check();
        if (typeof id !== 'string' || !issued.test(id)) deny();
        return sdk.uploader.destroy(id, {resource_type: 'image', invalidate: true});
      },
      rename: deny, move: deny,
    },
  } as unknown as typeof Cloud;
}
