export interface BriefAlert {
  id: string
  level: 'critical' | 'warning' | 'ok'
  project: string
  projectId: string
  title: string
  detail: string
  metric?: string
  metricDelta?: string
  action: string
  href: string
}

export interface MorningBrief {
  generatedAt: string
  date: string
  totalAlerts: number
  criticalCount: number
  warningCount: number
  alerts: BriefAlert[]
  aiSummary: string
  source: string
}
