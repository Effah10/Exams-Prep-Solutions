export const publicRoutes = {
  home: "/",
  pricing: "/pricing",
  faq: "/faq",
  contact: "/contact",
} as const;

export const authRoutes = {
  login: "/login",
  register: "/register",
} as const;

export const studentRoutes = {
  dashboard: "/student/dashboard",
} as const;

export const adminRoutes = {
  dashboard: "/admin/dashboard",
} as const;

export const implementedRoutes = [
  publicRoutes.home,
  publicRoutes.pricing,
  publicRoutes.faq,
  publicRoutes.contact,
  authRoutes.login,
  authRoutes.register,
  studentRoutes.dashboard,
  adminRoutes.dashboard,
] as const;

export type ImplementedRoute = (typeof implementedRoutes)[number];

export function isImplementedRoute(href: string): href is ImplementedRoute {
  return implementedRoutes.includes(href as ImplementedRoute);
}
