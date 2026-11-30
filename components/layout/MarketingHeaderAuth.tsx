"use client";

import { lazy, Suspense } from "react";
import type { Route } from "next";
import Link from "next/link";
import { PublicLink } from "@/components/marketing/public-site/PublicInteraction";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/useMe";
import { useSiteSignInHref } from "@/hooks/useSiteSignInHref";
import { AUTH } from "@/lib/marketing/copy/auth";
import { PRODUCT_STORY } from "@/lib/marketing/copy/product-story";
import { SITE_WORKSPACE_COPY } from "@/lib/marketing/copy/workspace";
import { cn } from "@/lib/utils";

const AvatarMenu = lazy(() => import("@/components/layout/AvatarMenu").then(module => ({ default: module.AvatarMenu })));

type HeaderAuthProps = {
  mode?: "desktop" | "mobileTop" | "mobileSheet";
  onNavigate?: () => void;
};

function AnalyzeAction({ mode, onNavigate }: HeaderAuthProps) {
  return <Button variant="brand" size="sm" className={cn("whitespace-nowrap", mode === "mobileSheet" && "w-full")} asChild>
    <PublicLink href="/new" target="analyze" onClick={onNavigate}>{PRODUCT_STORY.action}</PublicLink>
  </Button>;
}

function SignedOutActions({ mode = "desktop", onNavigate, signInHref }: HeaderAuthProps & { signInHref: Route }) {
  const signIn = <Link prefetch={false} href={signInHref} onClick={onNavigate} className="inline-flex min-h-11 min-w-11 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{AUTH.signIn.cta}</Link>;
  if (mode === "mobileTop") return signIn;
  return <div className={cn("flex items-center gap-2", mode === "mobileSheet" && "flex-col items-stretch")}>
    {mode === "mobileSheet" ? <Button variant="outline" size="sm" className="w-full" asChild><Link prefetch={false} href={signInHref} onClick={onNavigate}>{AUTH.signIn.cta}</Link></Button> : signIn}
    <AnalyzeAction mode={mode} onNavigate={onNavigate} />
  </div>;
}

export function MarketingHeaderAuth(props: HeaderAuthProps) {
  return <Suspense fallback={<SignedOutActions {...props} signInHref="/sign-in" />}>
    <MarketingHeaderAuthContent {...props} />
  </Suspense>;
}

function MarketingHeaderAuthContent({ mode = "desktop", onNavigate }: HeaderAuthProps) {
  const { user } = useMe();
  const signInHref = useSiteSignInHref();
  if (!user) return <SignedOutActions mode={mode} onNavigate={onNavigate} signInHref={signInHref} />;
  if (mode === "mobileSheet") return <div className="flex flex-col items-stretch gap-2">
    <Button variant="outline" size="sm" className="w-full justify-center" asChild><Link prefetch={false} href="/dashboard" onClick={onNavigate}>{SITE_WORKSPACE_COPY.websites}</Link></Button>
    <AnalyzeAction mode={mode} onNavigate={onNavigate} />
  </div>;
  const accountMenu = <Suspense fallback={
    <Button variant="ghost" size="sm" asChild><Link prefetch={false} href="/dashboard">{SITE_WORKSPACE_COPY.websites}</Link></Button>
  }><AvatarMenu user={user} /></Suspense>;
  if (mode === "mobileTop") return accountMenu;
  return <div className="ml-2 flex items-center gap-2">{accountMenu}</div>;
}
