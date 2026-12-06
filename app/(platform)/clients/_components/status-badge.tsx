import { Badge } from '@/components/ui/badge'
import type { Client } from '@/lib/data/platform'

export function StatusBadge({ status }: { status: Client['status'] }) {
  if (status === 'active') return <Badge variant="secondary">Active</Badge>
  return <Badge variant="destructive">{status === 'suspended' ? 'Suspended' : 'Being deleted'}</Badge>
}
