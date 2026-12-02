'use client'

import { Suspense } from 'react'
import { AuthFlow } from '@/components/auth/AuthFlow'
import { AuthCardSkeleton } from '@/components/auth/AuthCardSkeleton'
import { AUTH } from '@/lib/marketing/copy/auth'

export default function SignInPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton title={AUTH.signIn.title} subtitle={AUTH.signIn.subtitle} />}>
      <AuthFlow mode="signin" />
    </Suspense>
  )
}
