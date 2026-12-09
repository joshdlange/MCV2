import type { Express, RequestHandler } from 'express';
import { getVaultIntel } from './services/vaultIntel';

/** Owner-only, read-only Vault Intel facts for the signed-in collector's dashboard. */
export function registerVaultIntelRoutes(app: Express, authenticate: RequestHandler) {
  app.get('/api/vault-intel', authenticate, async (req: any, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      res.json(await getVaultIntel(req.user.id));
    } catch (error) {
      console.error('[Vault Intel]', (error as Error)?.message ?? error);
      res.status(500).json({ message: 'Unable to load Vault Intel' });
    }
  });
}
