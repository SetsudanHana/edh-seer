export function simFilesUnder(dir: string): string[];
export function simDeployProblem(dir: string, env?: Record<string, string | undefined>, clientDir?: string): string | null;
export function simWorkerChunks(dist: string): string[];
