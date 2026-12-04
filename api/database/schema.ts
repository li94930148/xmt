import { initializeCoreSchema } from './schema/core.js';
import { initializeContentSchema } from './schema/content.js';
import { initializeSocialSchema } from './schema/social.js';
import { initializeReportingSchema } from './schema/reports.js';
import { initializeAccessWorkflowSchema } from './schema/access-workflow.js';

export async function initTables() {
  await initializeCoreSchema();
  await initializeContentSchema();
  await initializeSocialSchema();
  await initializeReportingSchema();
  await initializeAccessWorkflowSchema();
}
