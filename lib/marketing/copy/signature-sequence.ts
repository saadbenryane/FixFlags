import { PRODUCT_STORY } from './product-story'

const [CHECK, FLAG, FIX, VERIFY] = PRODUCT_STORY.loop

/**
 * The homepage story: one sample Flag on a controlled demo store, from check to verified fix.
 * The visitor chooses a step and the corresponding captured evidence stays in view.
 */
export const SIGNATURE_SEQUENCE = {
  title: PRODUCT_STORY.loop.map(step => `${step}.`).join(' '),
  label: 'Demo store · No orders placed or payments made',
  phone: {
    /** The Check step walks the store: its home page, then the product page, then the tap that fails. */
    home: '/marketing/evidence/store-home.png',
    ready: '/marketing/evidence/purchase-ready.png',
    before: '/marketing/evidence/purchase-broken.png',
    beforeAlt: 'Canvas Tote product page on a phone. Add to cart was selected, the cart shows 0 items, and checkout stays closed.',
    after: '/marketing/evidence/purchase-verified.png',
    afterAlt: 'Canvas Tote product page on a phone after the fix. The cart shows 1 item and Checkout is available.',
  },
  heading: 'What happens in a check?',
  steps: [
    { id: 'check', tab: CHECK, caption: 'A browser opens a product page and taps Add to cart.' },
    { id: 'flag', tab: FLAG, caption: 'The cart stays empty. A screenshot shows exactly where the shopper got stuck.' },
    { id: 'fix', tab: FIX, caption: 'Copy the repair steps for your developer or AI builder.' },
    { id: 'verify', tab: VERIFY, caption: 'After you publish, recheck the same button. This time the tote appears in the cart.' },
  ],
  check: {
    title: 'Checking everydaygoods.example',
    state: 'Running',
    log: ['Opened the home page on a phone', 'Went to the Canvas Tote', 'Selected Add to cart', 'Waiting for the cart to update'],
  },
  flag: {
    label: 'Flag',
    title: 'Add to cart didn’t add the product',
    facts: [
      { label: 'What happened', value: 'The button responds, but the cart stays empty.' },
      { label: 'What should happen', value: 'The product appears in the cart and checkout opens.' },
    ],
  },
  fix: {
    title: 'Fix instructions',
    command: 'Restore Add to cart',
    lines: [
      'Page: /products/canvas-tote',
      'Action: select Add to cart',
      'Expected: the product appears in the cart.',
      'Stop before payment or placing an order.',
    ],
  },
  receipt: {
    stamp: 'Verified',
    title: 'Add to cart works again',
    rows: [
      { label: 'Before', value: 'Cart stayed empty' },
      { label: 'After', value: 'Canvas Tote in cart' },
      { label: 'Rechecked', value: 'Live site, 14 Sep 09:14 UTC' },
    ],
  },
  verifyAction: { label: 'See how verification works', href: '/how-it-works' },
} as const
