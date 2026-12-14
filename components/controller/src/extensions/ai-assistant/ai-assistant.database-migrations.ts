import { AiAssistantBaseline1796000000001 } from './migrations/database/1796000000001-baseline';
import { AiAssistantUserMemory1796000000002 } from './migrations/database/1796000000002-user-memory';

export const aiAssistantDatabaseMigrations = [
  AiAssistantBaseline1796000000001,
  AiAssistantUserMemory1796000000002,
];
