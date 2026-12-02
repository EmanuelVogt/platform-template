import { isIPv6 } from "node:net"

/**
 * Chave de rate-limit do IP. IPv6 agrupa no prefixo /64: um host recebe um /64
 * inteiro e, por endereço, teria bucket novo a cada request.
 */
export function ipBucketOf(ip: string | null | undefined): string {
  if (!ip) {
    return "noip"
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) {
    return mapped[1]!
  }
  if (!isIPv6(ip)) {
    return ip
  }
  const [head = "", tail] = ip.split("%")[0]!.split("::")
  const headGroups = head === "" ? [] : head.split(":")
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":")
  const zeros =
    tail === undefined
      ? []
      : Array<string>(8 - headGroups.length - tailGroups.length).fill("0")
  const groups = [...headGroups, ...zeros, ...tailGroups]
  return `${groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":")}::/64`
}
