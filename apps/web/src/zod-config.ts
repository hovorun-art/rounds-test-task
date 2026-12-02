import { z } from 'zod';

// Zod probes for eval support with Function(''); the page's CSP forbids eval, so the probe is skipped.
// Imported first in main.tsx: the contract schemas are built while the later imports load.
z.config({ jitless: true });
