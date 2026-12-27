/** Stands in for next/navigation. */
export const navigation = {
  path: '/',
  push: jest.fn(),
  reset() {
    navigation.path = '/'
    navigation.push.mockReset()
  },
}
const router = { push: (href: string) => navigation.push(href) }
export const useRouter = () => router
export const usePathname = () => navigation.path
