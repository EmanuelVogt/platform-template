import { describe, expect, it } from "vitest"

import { ipBucketOf } from "./ip-bucket"

describe("ipBucketOf", () => {
  it.each([
    [null, "noip"],
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    ["2001:DB8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
  ])("%s -> %s", (ip, bucket) => {
    expect(ipBucketOf(ip)).toBe(bucket)
  })

  it("dois endereços do mesmo /64 caem no mesmo bucket", () => {
    expect(ipBucketOf("2001:db8:1:2::1")).toBe(ipBucketOf("2001:db8:1:2:f::9"))
  })
})
