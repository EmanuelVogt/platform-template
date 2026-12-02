import { describe, expect, it, vi } from "vitest"

import { Device } from "../../../domain/entities/device.entity"
import { User, type UserProps } from "../../../domain/entities/user.entity"
import {
  InvalidCredentialsError,
  RateLimitedError,
} from "../../../domain/errors"
import { makeIdentityConfig } from "../../../testing/identity.config.fixture"
import { fakeRequestContext } from "../../request-context.fixture"
import { CreateSessionService } from "../../services/create-session.service"

import { LoginUseCase } from "./login.use-case"

const DUMMY_HASH = "argon2-dummy"
const ACCOUNT_KEY = "login:acct:ana@example.com"
const IP_KEY = "login:1.2.3.4:ana@example.com"
const IP_BUCKET_KEY = "login:ip:1.2.3.4"

/** Limiter que só nega as chaves listadas — separa o bucket de conta do de IP. */
function limiterDenying(denied: Record<string, number>) {
  return {
    consume: vi.fn((key: string) =>
      Promise.resolve(
        key in denied
          ? { allowed: false, retryAfterSeconds: denied[key]! }
          : { allowed: true, retryAfterSeconds: 0 }
      )
    ),
    peek: vi.fn((key: string) =>
      Promise.resolve(
        key in denied
          ? { allowed: false, retryAfterSeconds: denied[key]! }
          : { allowed: true, retryAfterSeconds: 0 }
      )
    ),
    reset: vi.fn().mockResolvedValue(undefined),
  }
}

function makeUser(over: { props?: Partial<UserProps> } = {}): User {
  return User.fromProps({
    id: "u-1",
    name: "Ana",
    email: "ana@example.com",
    passwordHash: "argon2-real",
    pepperVersion: 1,
    status: "active",
    emailVerified: true,
    pendingEmail: null,
    accessProfile: "admin",
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastResetRequestedAt: null,
    lastVerificationRequestedAt: null,
    lastEmailChangeRequestedAt: null,
    avatarAttachmentId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    deletedAt: null,
    createdByUserId: null,
    ...over.props,
  })
}

function makeDeps(over: Record<string, any> = {}) {
  const users = over.users ?? {
    findByEmail: vi.fn().mockResolvedValue(makeUser()),
    findByIdForUpdate: vi.fn().mockResolvedValue(makeUser()),
    update: vi.fn().mockResolvedValue(undefined),
    registerFailedAttempt: vi.fn().mockResolvedValue(undefined),
    findPermissions: vi.fn().mockResolvedValue([]),
  }
  const sessions = over.sessions ?? {
    create: vi.fn().mockResolvedValue(undefined),
    countByUser: vi.fn().mockResolvedValue(1),
    deleteOldestOverCap: vi.fn().mockResolvedValue(undefined),
    deleteByDevice: vi.fn().mockResolvedValue(undefined),
  }
  const hasher = over.hasher ?? {
    verify: vi.fn().mockResolvedValue(true),
    needsRehash: vi.fn().mockReturnValue(false),
    hash: vi.fn().mockResolvedValue("argon2-rehashed"),
  }
  const tokens = over.tokens ?? {
    generate: vi.fn().mockReturnValue({ raw: "raw-sess", hash: "hash-sess" }),
    hashOf: vi.fn().mockReturnValue("email-hash"),
  }
  const rateLimiter = over.rateLimiter ?? {
    consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
    peek: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
    reset: vi.fn().mockResolvedValue(undefined),
  }
  const authEvents = over.authEvents ?? {
    record: vi.fn().mockResolvedValue(undefined),
    recordInTx: vi.fn().mockResolvedValue(undefined),
  }
  const clock = over.clock ?? {
    now: () => new Date("2026-05-30T00:00:00.000Z"),
  }
  const ctx =
    over.ctx ??
    fakeRequestContext(() => ({
      ip: "1.2.3.4",
      userAgent: "jest",
      correlationId: "c1",
      locale: "pt-BR",
      userId: null,
      sessionId: null,
    }))
  const outbox = over.outbox ?? {
    publish: vi.fn().mockResolvedValue(undefined),
  }
  const devices = over.devices ?? {
    findByUserAndCookieHash: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue(undefined),
  }
  const config = makeIdentityConfig()
  const createSession = new CreateSessionService(
    sessions,
    devices,
    tokens,
    config,
    ctx
  )
  const uc = new LoginUseCase(
    users,
    hasher,
    tokens,
    rateLimiter,
    authEvents,
    clock,
    ctx,
    config,
    outbox,
    createSession
  )
  Reflect.set(uc, "dummyHash", DUMMY_HASH)
  return {
    uc,
    users,
    sessions,
    devices,
    hasher,
    tokens,
    rateLimiter,
    authEvents,
    clock,
    ctx,
    outbox,
  }
}

describe("LoginUseCase", () => {
  it("credenciais válidas retornam user + sessionToken raw e criam sessão", async () => {
    const t = makeDeps()
    const out = await t.uc.execute({
      email: "ana@example.com",
      password: "ok",
      rememberMe: true,
    })
    expect(out.sessionToken).toBe("raw-sess")
    expect(t.sessions.create).toHaveBeenCalledTimes(1)
    // sessionId (PK) volta no output p/ o controller assinar o cookie CSRF.
    expect(typeof out.sessionId).toBe("string")
    expect(out.sessionId.length).toBeGreaterThan(0)
    // Fonte única: ip/userAgent da sessão vêm do ctx, não de input.
    const created = t.sessions.create.mock.calls[0]?.[0] as {
      props: { ipAddress: string | null; userAgent: string | null }
    }
    expect(created.props.ipAddress).toBe("1.2.3.4")
    expect(created.props.userAgent).toBe("jest")
    // login_success é atrelado à tx (recordInTx); record (raiz) é só do caminho de falha.
    expect(t.authEvents.recordInTx).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ eventType: "login_success" }),
      })
    )
    expect(t.authEvents.record).not.toHaveBeenCalled()
  })

  describe("throttle de login (só falhas contam)", () => {
    const attempt = (t: ReturnType<typeof makeDeps>, password = "x") =>
      t.uc.execute({
        email: "ana@example.com",
        password,
        rememberMe: false,
      })

    it.each([
      ["ip", IP_BUCKET_KEY],
      ["account_ip", IP_KEY],
      ["account", ACCOUNT_KEY],
    ])(
      "bucket %s estourado: 401 idêntico a senha errada, verify dummy, sem lookup",
      async (scope, key) => {
        const t = makeDeps({ rateLimiter: limiterDenying({ [key]: 42 }) })

        const error = await attempt(t, "ok")
          .then(() => null)
          .catch((e: unknown) => e)

        expect(error).toBeInstanceOf(InvalidCredentialsError)
        expect(error).not.toBeInstanceOf(RateLimitedError)
        expect(t.hasher.verify).toHaveBeenCalledTimes(1)
        expect(t.hasher.verify).toHaveBeenCalledWith("ok", DUMMY_HASH)
        expect(t.users.findByEmail).not.toHaveBeenCalled()
        expect(t.rateLimiter.reset).not.toHaveBeenCalled()
        // rate_limited_burst persiste FORA da tx (record), nunca via recordInTx.
        expect(t.authEvents.record).toHaveBeenCalledWith(
          expect.objectContaining({
            props: expect.objectContaining({
              eventType: "rate_limited_burst",
              metadata: { retryAfterSeconds: 42, scope },
            }),
          })
        )
        expect(t.authEvents.recordInTx).not.toHaveBeenCalled()
      }
    )

    it("e-mail desconhecido é negado de forma idêntica ao existente", async () => {
      const unknownKey = "login:acct:nao-existe@example.com"
      const known = makeDeps({
        rateLimiter: limiterDenying({ [ACCOUNT_KEY]: 42 }),
      })
      const unknown = makeDeps({
        rateLimiter: limiterDenying({ [unknownKey]: 42 }),
        users: {
          findByEmail: vi.fn().mockResolvedValue(null),
          update: vi.fn(),
        },
      })
      const errorOf = (t: ReturnType<typeof makeDeps>, email: string) =>
        t.uc
          .execute({ email, password: "x", rememberMe: false })
          .then(() => null)
          .catch((error: unknown) => {
            const e = error as InvalidCredentialsError
            return {
              name: e.constructor.name,
              status: e.status,
              message: e.message,
            }
          })

      expect(await errorOf(unknown, "nao-existe@example.com")).toEqual(
        await errorOf(known, "ana@example.com")
      )
    })

    it("lê o IP e consome IP+conta e conta, nessa ordem, com a janela única", async () => {
      const t = makeDeps()
      await attempt(t, "ok")
      expect(t.rateLimiter.peek.mock.calls).toEqual([[IP_BUCKET_KEY, 100, 900]])
      expect(t.rateLimiter.consume.mock.calls).toEqual([
        [IP_KEY, 10, 900],
        [ACCOUNT_KEY, 100, 900],
      ])
    })

    it("o bucket do IP só consome em senha errada", async () => {
      const failing = makeDeps({
        hasher: {
          verify: vi.fn().mockResolvedValue(false),
          needsRehash: () => false,
          hash: vi.fn(),
        },
      })
      await expect(attempt(failing, "wrong")).rejects.toBeInstanceOf(
        InvalidCredentialsError
      )
      expect(
        failing.rateLimiter.consume.mock.calls.map((c: unknown[]) => c[0])
      ).toContain(IP_BUCKET_KEY)

      const ok = makeDeps()
      await attempt(ok, "ok")
      expect(
        ok.rateLimiter.consume.mock.calls.map((c: unknown[]) => c[0])
      ).not.toContain(IP_BUCKET_KEY)
    })

    it("IP esgotado não consome o teto global da conta (atacante isolado não tranca o dono)", async () => {
      const t = makeDeps({
        rateLimiter: limiterDenying({ [IP_BUCKET_KEY]: 5 }),
      })
      await expect(attempt(t)).rejects.toBeInstanceOf(InvalidCredentialsError)
      const keys = t.rateLimiter.consume.mock.calls.map((c: unknown[]) => c[0])
      expect(keys).not.toContain(ACCOUNT_KEY)
      expect(keys).not.toContain(IP_KEY)
    })

    it("a chave da conta usa o e-mail normalizado — o mesmo do repositório", async () => {
      const t = makeDeps()
      await t.uc.execute({
        email: "  ANA@Example.COM  ",
        password: "ok",
        rememberMe: false,
      })
      expect(
        t.rateLimiter.consume.mock.calls.map((c: unknown[]) => c[0])
      ).toContain(ACCOUNT_KEY)
      expect(t.users.findByEmail).toHaveBeenCalledWith("ana@example.com")
    })

    it("login bem-sucedido zera conta e IP+conta, mas não o bucket do IP", async () => {
      const t = makeDeps()
      await attempt(t, "ok")
      expect(t.rateLimiter.reset).toHaveBeenCalledWith(ACCOUNT_KEY)
      expect(t.rateLimiter.reset).toHaveBeenCalledWith(IP_KEY)
      expect(t.rateLimiter.reset).not.toHaveBeenCalledWith(IP_BUCKET_KEY)
    })

    it("login falho NÃO zera nenhum bucket", async () => {
      const t = makeDeps({
        hasher: {
          verify: vi.fn().mockResolvedValue(false),
          needsRehash: () => false,
          hash: vi.fn(),
        },
      })
      await expect(attempt(t, "wrong")).rejects.toBeInstanceOf(
        InvalidCredentialsError
      )
      expect(t.rateLimiter.reset).not.toHaveBeenCalled()
    })
  })

  it("usuário inexistente: roda verify dummy e lança InvalidCredentialsError", async () => {
    const t = makeDeps({
      users: { findByEmail: vi.fn().mockResolvedValue(null), update: vi.fn() },
    })
    await expect(
      t.uc.execute({
        email: "no@example.com",
        password: "x",
        rememberMe: false,
      })
    ).rejects.toBeInstanceOf(InvalidCredentialsError)
    expect(t.hasher.verify).toHaveBeenCalledWith("x", DUMMY_HASH)
  })

  it("conta com lockedUntil: senha correta entra e limpa o lockout", async () => {
    const locked = makeUser({
      props: {
        lockedUntil: new Date("2026-05-30T01:00:00.000Z"),
        failedLoginAttempts: 5,
      },
    })
    const t = makeDeps({
      users: {
        findByEmail: vi.fn().mockResolvedValue(locked),
        findByIdForUpdate: vi.fn().mockResolvedValue(locked),
        update: vi.fn().mockResolvedValue(undefined),
        findPermissions: vi.fn().mockResolvedValue([]),
      },
    })
    const out = await t.uc.execute({
      email: "ana@example.com",
      password: "ok",
      rememberMe: false,
    })
    expect(out.sessionToken).toBe("raw-sess")
    expect(t.hasher.verify).toHaveBeenCalledWith("ok", "argon2-real")
    expect(t.users.update).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({
          failedLoginAttempts: 0,
          lockedUntil: null,
        }),
      })
    )
  })

  it("senha errada: grava login_failed FORA da tx e NÃO incrementa lockout", async () => {
    const t = makeDeps({
      hasher: {
        verify: vi.fn().mockResolvedValue(false),
        needsRehash: () => false,
        hash: vi.fn(),
      },
    })
    await expect(
      t.uc.execute({
        email: "ana@example.com",
        password: "wrong",
        rememberMe: false,
      })
    ).rejects.toBeInstanceOf(InvalidCredentialsError)
    expect(t.authEvents.record).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ eventType: "login_failed" }),
      })
    )
    expect(t.users.registerFailedAttempt).not.toHaveBeenCalled()
    expect(t.authEvents.record).not.toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ eventType: "account_locked" }),
      })
    )
    expect(t.outbox.publish).not.toHaveBeenCalled()
    expect(t.users.update).not.toHaveBeenCalled()
  })

  it("usuário pending (sem senha) é rejeitado com InvalidCredentialsError", async () => {
    const t = makeDeps({
      users: {
        findByEmail: vi.fn().mockResolvedValue(
          User.create({
            name: "Ana",
            email: "ana@x.test",
            accessProfile: "admin",
          })
        ),
        registerFailedAttempt: vi.fn().mockResolvedValue(null),
      },
    })
    await expect(
      t.uc.execute({
        email: "ana@x.test",
        password: "qualquer-senha",
        rememberMe: false,
      })
    ).rejects.toBeInstanceOf(InvalidCredentialsError)
  })

  it("rehash-on-login: needsRehash true re-hasheia e persiste", async () => {
    const t = makeDeps({
      hasher: {
        verify: vi.fn().mockResolvedValue(true),
        needsRehash: () => true,
        hash: vi.fn().mockResolvedValue("argon2-new"),
      },
    })
    await t.uc.execute({
      email: "ana@example.com",
      password: "ok",
      rememberMe: false,
    })
    expect(t.hasher.hash).toHaveBeenCalledWith("ok")
    expect(t.users.update).toHaveBeenCalled()
  })

  describe("resolução de device", () => {
    it("reusa o device quando o cookie casa (hit) — não cria, mantém o cookie", async () => {
      const existing = Device.fromProps({
        id: "dev-1",
        userId: "u-1",
        cookieTokenHash: "h",
        label: null,
        firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      })
      const t = makeDeps({
        devices: {
          findByUserAndCookieHash: vi.fn().mockResolvedValue(existing),
          create: vi.fn(),
        },
        tokens: {
          generate: vi
            .fn()
            .mockReturnValue({ raw: "raw-sess", hash: "hash-sess" }),
          hashOf: vi.fn().mockReturnValue("h"),
        },
      })
      const out = await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: "raw-cookie",
      })
      expect(t.devices.create).not.toHaveBeenCalled()
      expect(out.deviceCookie).toBe("raw-cookie")
      const created = t.sessions.create.mock.calls[0]?.[0] as {
        props: { deviceId: string | null }
      }
      expect(created.props.deviceId).toBe("dev-1")
    })

    it("sem cookie (miss): gera token novo e cria device", async () => {
      const t = makeDeps({
        tokens: {
          generate: vi
            .fn()
            .mockReturnValue({ raw: "new-raw", hash: "new-hash" }),
          hashOf: vi.fn().mockReturnValue("email-hash"),
        },
      })
      const out = await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: null,
      })
      expect(t.devices.create).toHaveBeenCalled()
      expect(out.deviceCookie).toBe("new-raw")
    })

    it("cookie de outro user: cria row nova com o MESMO hash, mantém o cookie", async () => {
      const t = makeDeps({
        devices: {
          findByUserAndCookieHash: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue(undefined),
        },
        tokens: {
          generate: vi
            .fn()
            .mockReturnValue({ raw: "raw-sess", hash: "hash-sess" }),
          hashOf: vi.fn().mockReturnValue("shared-hash"),
        },
      })
      const out = await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: "shared-raw",
      })
      expect(t.devices.create).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({ cookieTokenHash: "shared-hash" }),
        })
      )
      expect(out.deviceCookie).toBe("shared-raw")
    })

    it("relogin com device conhecido revoga as sessões anteriores do device", async () => {
      const existing = Device.fromProps({
        id: "dev-1",
        userId: "u-1",
        cookieTokenHash: "h",
        label: null,
        firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      })
      const t = makeDeps({
        devices: {
          findByUserAndCookieHash: vi.fn().mockResolvedValue(existing),
          create: vi.fn(),
        },
        tokens: {
          generate: vi
            .fn()
            .mockReturnValue({ raw: "raw-sess", hash: "hash-sess" }),
          hashOf: vi.fn().mockReturnValue("h"),
        },
      })
      await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: "raw-cookie",
      })
      expect(t.sessions.deleteByDevice).toHaveBeenCalledWith("dev-1")
      // Revoga ANTES de criar a nova sessão — senão a recém-criada morreria junto.
      expect(
        t.sessions.deleteByDevice.mock.invocationCallOrder[0]
      ).toBeLessThan(t.sessions.create.mock.invocationCallOrder[0] ?? 0)
    })

    it("device novo não revoga sessão nenhuma", async () => {
      const t = makeDeps()
      await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: null,
      })
      expect(t.sessions.deleteByDevice).not.toHaveBeenCalled()
    })
  })

  describe("produtor device_new_login", () => {
    it("login sem device cookie publica device_new_login", async () => {
      const t = makeDeps()
      await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
      })
      expect(t.outbox.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          eventName: "notification.requested",
          payload: expect.objectContaining({
            type: "device_new_login",
            recipientId: "u-1",
            data: expect.objectContaining({
              email: "ana@example.com",
              deviceLabel: expect.any(String),
              at: expect.any(String),
            }),
          }),
        })
      )
    })

    it("login com device cookie CONHECIDO não publica", async () => {
      const t = makeDeps({
        devices: {
          findByUserAndCookieHash: vi.fn().mockResolvedValue({
            props: { id: "d-1" },
          }),
          create: vi.fn(),
        },
      })
      await t.uc.execute({
        email: "ana@example.com",
        password: "ok",
        rememberMe: false,
        deviceCookie: "known-raw",
      })
      expect(t.outbox.publish).not.toHaveBeenCalled()
    })
  })
})
