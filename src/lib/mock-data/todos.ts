export type TaskSource = 'mars' | 'manual' | 'client' | 'review'
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'blocked'
export type TaskPriority = 'urgent' | 'high' | 'normal' | 'low'

export interface MarsTask {
  id: string
  title: string
  description: string
  source: TaskSource
  sourceRef?: string
  status: TaskStatus
  priority: TaskPriority
  assignee: string
  projectId: string | null
  projectName: string | null
  dueDate: string
  dueTime?: string
  tags: string[]
  createdAt: string
  completedAt?: string
  actionHref?: string
  actionLabel?: string
  artifact?: {
    type: 'article' | 'review' | 'ai_job' | 'wordpress'
    id: string
    title: string
    status: string
    href: string
  }
}
