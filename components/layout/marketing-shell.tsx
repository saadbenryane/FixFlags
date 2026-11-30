import { ActiveAuditBanner } from '@/components/audit/ActiveAuditBanner'
import { Footer } from '@/components/layout/footer'
import { Header } from '@/components/layout/header'
import { CustomerMain } from '@/components/layout/customer-frame'
import { MarketingHeaderAuth } from '@/components/layout/MarketingHeaderAuth'
import { MinimalFooter } from '@/components/layout/minimal-footer'
import { SupportProvider } from '@/components/live-support/SupportProvider'
import { SupportWidgetLazy } from '@/components/live-support/SupportWidgetLazy'
import { GlobalMeshBackdrop } from '@/components/marketing/landing/GlobalMeshBackdrop'

interface MarketingShellProps {
  children: React.ReactNode
  footer?: 'default' | 'minimal' | 'none'
  focused?: boolean
  showSupport?: boolean
}

export function MarketingShell({ children, footer = 'default', focused = false, showSupport = false }: MarketingShellProps) {
  const shell = (
    <div className="relative flex min-h-screen flex-col bg-[hsl(var(--canvas))]">
      {!focused && <GlobalMeshBackdrop fixed intensity="full" />}
      <div className="relative z-0 flex min-h-screen flex-col">
        <Header right={focused ? null : <MarketingHeaderAuth />} showNavigation={!focused} />
        <ActiveAuditBanner />
        <CustomerMain className="min-h-[calc(100dvh-var(--header-height-marketing))]">{children}</CustomerMain>
        {footer === 'default' && <Footer />}
        {footer === 'minimal' && <MinimalFooter />}
        {showSupport && <SupportWidgetLazy />}
      </div>
    </div>
  )
  return showSupport ? <SupportProvider>{shell}</SupportProvider> : shell
}
