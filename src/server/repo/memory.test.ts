import { MemoryRepo } from '@/server/repo/memory';
import { runRepoContract } from '@/server/repo/contract';

runRepoContract('memory', async () => new MemoryRepo());
