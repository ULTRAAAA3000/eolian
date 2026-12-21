import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { handoffPrompt } from '../src/lib/cms/handoff';
import { createCmsExtension } from '../src/lib/cms/mcp';
import { MemoryStore } from '../src/lib/doctor/store';
import { sqliteD1 } from './support';

describe('handing a task to an agent', () => {
  it('tells an agent on the open connector how to reach an account site', async () => {
    const db = sqliteD1();
    await applyMigrations(db);
    const core = createCore({ db, blobs: new MemoryBlobStore() });
    const cms = createCmsExtension({
      core,
      origin: 'https://eolian.app',
      store: new MemoryStore(),
    });
    for (const args of [{}, { site_token: 'eol_wrong' }]) {
      const r = (await cms.call(
        'files_list',
        args,
        new Request('https://eolian.app/mcp', { method: 'POST' }),
        'ip',
      )) as { isError?: boolean; content: { text: string }[] };
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toContain('https://eolian.app/mcp/account');
      expect(r.content[0]!.text).toContain('do not call site_create');
    }
  });

  it('names the signed-in connector in the prompt', () => {
    expect(handoffPrompt('my site "A"', 'fix it', 'https://eolian.app/mcp/account')).toContain(
      'https://eolian.app/mcp/account',
    );
  });
});
