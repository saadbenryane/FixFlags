import { AuthCard } from './AuthCard'
import { Skeleton } from '@/components/ui/skeleton'
import { AUTH } from '@/lib/marketing/copy/auth'

export function AuthControlsLoading({ label = AUTH.preparingSecureSignIn }: { label?: string }) {
  return (
    <div className="space-y-4" role="status">
      <p className="text-center text-sm text-muted-foreground">{label}</p>
      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-11 w-full rounded-control motion-reduce:animate-none" />
        <Skeleton className="h-11 w-full rounded-control motion-reduce:animate-none" />
        <Skeleton className="h-11 w-full rounded-control motion-reduce:animate-none" />
      </div>
    </div>
  )
}

export function AuthCardSkeleton({ title, subtitle, label }: { title: string; subtitle: string; label?: string }) {
  return (
    <AuthCard title={title} subtitle={subtitle}>
      <AuthControlsLoading label={label} />
    </AuthCard>
  )
}
