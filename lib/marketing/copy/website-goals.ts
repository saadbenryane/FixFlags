/** One set of customer questions for the homepage and public discovery. */
export const WEBSITE_GOALS = [
  { href: '/solutions/paid-traffic', label: 'Paid campaigns', question: 'Does the ad lead to a working page?' },
  { href: '/solutions/ecommerce', label: 'Online stores', question: 'Can shoppers reach checkout?' },
  { href: '/solutions/services', label: 'Service businesses', question: 'Can a visitor request a quote?' },
  { href: '/solutions/bookings', label: 'Appointments', question: 'Does the booking link still open?' },
  { href: '/solutions/saas', label: 'SaaS', question: 'Did signup break after a release?' },
  { href: '/for-agencies', label: 'Agencies', question: 'How can I show a client the fix worked?' },
  { href: '/ai-builders', label: 'AI builders', question: 'What should I ask my AI to fix?' },
] as const
