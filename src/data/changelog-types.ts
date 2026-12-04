export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  impactScope?: string[];
  changes: {
    type: 'feature' | 'improvement' | 'fix' | 'security';
    description: string;
  }[];
}
