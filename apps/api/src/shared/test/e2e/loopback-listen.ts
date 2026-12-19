import type { Server } from "node:http"

const LOOPBACK_HOST = "127.0.0.1"

/**
 * Supertest conecta em `127.0.0.1:<porta>`, mas o `listen(0)` por request liga
 * no wildcard `::`; outro processo da mesma execução pode já ocupar a porta em
 * `127.0.0.1` e a request cai em outro servidor. Ligar em loopback exige um
 * `listen` com host, que só publica o endereço de forma assíncrona — o supertest
 * lê `address()` de forma síncrona. Por isso o servidor sobe uma vez, aqui.
 *
 * Um `listen` posterior de um spec sobre o servidor já ouvindo não lança
 * `ERR_SERVER_ALREADY_LISTEN`: só chama o callback, para os specs que abrem a
 * própria porta continuarem válidos.
 */
export async function listenOnLoopback(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, LOOPBACK_HOST, () => {
      server.off("error", reject)
      resolve()
    })
  })
  const listen = server.listen.bind(server) as (...args: unknown[]) => Server
  server.listen = ((...args: unknown[]) => {
    const callback = args.find((arg) => typeof arg === "function") as
      | (() => void)
      | undefined
    if (!server.listening) return listen(...args)
    if (callback) process.nextTick(callback)
    return server
  }) as Server["listen"]
}
