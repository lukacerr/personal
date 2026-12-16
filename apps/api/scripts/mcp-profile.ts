import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export const environment = z.enum(['local', 'production']);
export const profileName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const profileDir = join(homedir(), '.personal-mcp');
export const profilePath = (mode: string, name: string) =>
	join(profileDir, `${mode}-${name}.json`);
export const profileSchema = z.object({
	token: z.string().regex(/^pmt_[A-Za-z0-9_-]{43}$/),
	scopes: z.array(z.string()),
	expiresAt: z.iso.datetime(),
});
