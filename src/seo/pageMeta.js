export const SITE_URL = 'https://workshop-workspace.vercel.app'

export const PAGE_META = {
  '/': {
    title: 'Workshop — GST Billing, Inventory & Retail Reports',
    description: 'Workshop brings GST billing, quotations, inventory, customer records, workflow automation and retail reports into one retail operations platform.',
    indexable: true,
    file: 'index.html',
  },
  '/login': {
    title: 'Log In to Workshop | Retail Billing & Inventory Platform',
    description: 'Log in to Workshop using your email and password or a one-time email code to manage your billing, quotations, inventory, customers and reports.',
    indexable: false,
    file: 'login.html',
  },
  '/signup': {
    title: 'Create a Workshop Account | GST Billing & Inventory Setup',
    description: 'Create a Workshop account with email and password or Google. Add your workspace, business details, GSTIN, logo and team in a few simple steps.',
    indexable: true,
    file: 'signup.html',
  },
  '/forgot-password': {
    title: 'Reset Your Workshop Password | Email Verification Code',
    description: 'Enter your registered Workshop email to receive a 6-digit verification code, then enter that code and choose a new password for your account.',
    indexable: false,
    file: 'forgot-password.html',
  },
  '/privacy': {
    title: 'Workshop Privacy Policy | How We Collect and Protect Data',
    description: 'Learn how Workshop collects, uses and protects account, billing and customer data, including GST reports, encrypted access and third-party services.',
    indexable: true,
    file: 'privacy.html',
  },
  '/terms': {
    title: 'Workshop Terms of Service | Billing & Platform Rules',
    description: "Read Workshop's Terms of Service, covering account responsibilities, acceptable use, data ownership, liability limits and changes to the platform.",
    indexable: true,
    file: 'terms.html',
  },
  '/billing/new': {
    title: 'New Bill | Create a GST Invoice in Workshop Billing',
    description: 'Create a new bill in Workshop: add products and a customer, set quantities and discounts, then set payment, tax and due date for the invoice.',
    indexable: false,
    file: 'billing-new.html',
  },
}


export function normalizePathname(pathname) {
  if (!pathname) return '/'
  let clean = String(pathname).split('?')[0].split('#')[0]
  while (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1)
  }
  return clean || '/'
}

export function getPageMeta(pathname) {
  return PAGE_META[normalizePathname(pathname)] || null
}
