import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { createContext, use, useMemo, type ReactNode } from "react"

const StoryContext = createContext<ReactNode>(null)

function StoryOutlet() {
  return <>{use(StoryContext)}</>
}

type StoryRouterProps = {
  children: ReactNode
  route?: string
}

/**
 * Router em memória para stories: a árvore tem só a raiz (pública) e renderiza
 * a story nela, então `useNavigate`/`useLocation` funcionam. Sem catch boundary
 * global nem errorComponent — uma story que lança precisa falhar alto, não
 * virar tela vazia.
 */
export function StoryRouter({ children, route = "/" }: StoryRouterProps) {
  const router = useMemo(
    () =>
      createRouter({
        routeTree: createRootRoute({
          staticData: { access: { kind: "public" } },
          component: StoryOutlet,
        }),
        history: createMemoryHistory({ initialEntries: [route] }),
        disableGlobalCatchBoundary: true,
      }),
    [route]
  )
  return (
    <StoryContext value={children}>
      <RouterProvider router={router} />
    </StoryContext>
  )
}
