'use client'

import { Suspense } from 'react'
import { AuthFlow } from '@/components/auth/AuthFlow'
import { AuthCardSkeleton } from '@/components/auth/AuthCardSkeleton'
import { AUTH } from '@/lib/marketing/copy/auth'

export default function SignUpPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton title={AUTH.signUp.title} subtitle={AUTH.signUp.subtitle} label={AUTH.signUp.preparing} />}>
      <AuthFlow mode="signup" />
    </Suspense>
  )
}
