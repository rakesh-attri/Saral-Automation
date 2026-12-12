import { readFile } from 'node:fs/promises';
import { projectFile, type StepExecutor } from '@saral/engine';
import type { ReadFileStep } from '@saral/model';
import { describe, schema } from './schema';

/** Read File: a project text file or an http(s) URL into the output (`options.saveTo`). */
export const readFileStep: StepExecutor<ReadFileStep> = {
  type: 'readFile',
  schema,
  describe,
  async execute(step, ctx) {
    const source = ctx.text(step.source).trim();
    if (/^https?:\/\//i.test(source)) {
      const res = await fetch(source);
      if (!res.ok) throw new Error(`Read File ${source}: HTTP ${res.status} ${res.statusText}`);
      const text = await res.text();
      ctx.log(`read ${text.length} characters from ${source}`);
      return { output: text };
    }
    const text = (await readFile(projectFile(ctx.projectRoot, source), 'utf8')).replace(
      /^\uFEFF/,
      '',
    );
    ctx.log(`read ${text.length} characters from ${source}`);
    return { output: text };
  },
};
