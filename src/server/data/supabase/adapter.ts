import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  ConstraintError,
  PRIMARY_KEYS,
  VersionConflictError,
  type DataAdapter,
  type Equality,
  type QueryOptions,
  type RpcMap,
  type RpcName,
  type TableName,
  type Tables,
  type Tx,
} from "../port";

/**
 * Adaptateur Supabase. Il expose exactement le meme contrat que
 * l'adaptateur de demonstration.
 *
 * Deux differences assumees et documentees :
 *  - les colonnes sont en snake_case en base, la conversion est faite ici ;
 *  - une transaction multi-instructions n'existe pas sur l'API REST, donc les
 *    operations qui doivent etre atomiques passent par `rpc`, c'est-a-dire les
 *    fonctions SQL definies dans `supabase/migrations`. `transaction()` ne
 *    promet donc pas l'atomicite sur ce chemin : le code metier critique
 *    appelle `rpc`.
 *
 * Deux modes d'acces :
 *
 *  - `requete` construit le client a partir des cookies de la requete. La
 *    session de l'utilisateur part avec chaque appel, `auth.uid()` est
 *    renseigne, et les politiques RLS s'appliquent. C'est le mode normal.
 *  - `service` utilise la cle secrete et **contourne RLS**. Reserve aux
 *    taches hors requete, ou il n'y a aucun utilisateur : le worker
 *    d'emails. Jamais sur un chemin accessible depuis le navigateur.
 *
 * Le client est construit au moment du `read` ou du `transaction`, pas a la
 * creation de l'adaptateur : c'est ce qui permet a `getDataAdapter()` de
 * rester synchrone et aux appelants de ne rien savoir de tout ceci.
 */

const toSnake = (key: string): string =>
  key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const toCamel = (key: string): string =>
  key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function rowToDb(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toSnake(k)] = v;
  return out;
}

function rowFromDb(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out;
}

function mapError(error: { code?: string; message: string }): never {
  if (error.code === "23505" || error.code === "23514") {
    throw new ConstraintError(error.code, error.message);
  }
  if (error.code === "23505") {
    throw new ConstraintError("unique_violation", error.message);
  }
  if (error.code === "40001" || error.message.includes("version")) {
    throw new VersionConflictError(error.message);
  }
  throw new ConstraintError(error.code ?? "db_error", error.message);
}

class SupabaseTx implements Tx {
  constructor(private readonly client: SupabaseClient) {}

  private build<K extends TableName>(table: K, options?: QueryOptions<Tables[K]>) {
    let query = this.client.from(toSnake(table)).select("*");
    if (options?.where) {
      for (const [k, v] of Object.entries(options.where)) {
        if (v === undefined) continue;
        query = v === null ? query.is(toSnake(k), null) : query.eq(toSnake(k), v);
      }
    }
    if (options?.whereIn) {
      for (const [k, values] of Object.entries(options.whereIn)) {
        if (!Array.isArray(values)) continue;
        query = query.in(toSnake(k), values as unknown[]);
      }
    }
    if (options?.orderBy) {
      query = query.order(toSnake(options.orderBy.column), {
        ascending: options.orderBy.direction !== "desc",
      });
    }
    const offset = options?.offset ?? 0;
    if (options?.limit !== undefined) {
      query = query.range(offset, offset + options.limit - 1);
    } else if (offset > 0) {
      query = query.range(offset, offset + 999);
    }
    return query;
  }

  async select<K extends TableName>(
    table: K,
    options?: QueryOptions<Tables[K]>,
  ): Promise<Tables[K][]> {
    const { data, error } = await this.build(table, options);
    if (error) mapError(error);
    return (data ?? []).map((r) => rowFromDb(r as Record<string, unknown>)) as unknown as Tables[K][];
  }

  async selectOne<K extends TableName>(
    table: K,
    options?: QueryOptions<Tables[K]>,
  ): Promise<Tables[K] | null> {
    const rows = await this.select(table, { ...options, limit: 1 });
    return rows[0] ?? null;
  }

  async count<K extends TableName>(
    table: K,
    options?: QueryOptions<Tables[K]>,
  ): Promise<number> {
    const rows = await this.select(table, options);
    return rows.length;
  }

  async insert<K extends TableName>(
    table: K,
    row: Tables[K],
  ): Promise<Tables[K]> {
    const { data, error } = await this.client
      .from(toSnake(table))
      .insert(rowToDb(row as unknown as Record<string, unknown>))
      .select("*")
      .single();
    if (error) mapError(error);
    return rowFromDb(data as Record<string, unknown>) as unknown as Tables[K];
  }

  async insertMany<K extends TableName>(
    table: K,
    rows: readonly Tables[K][],
  ): Promise<Tables[K][]> {
    if (rows.length === 0) return [];
    const { data, error } = await this.client
      .from(toSnake(table))
      .insert(rows.map((r) => rowToDb(r as unknown as Record<string, unknown>)))
      .select("*");
    if (error) mapError(error);
    return (data ?? []).map((r) => rowFromDb(r as Record<string, unknown>)) as unknown as Tables[K][];
  }

  async update<K extends TableName>(
    table: K,
    id: string,
    patch: Partial<Tables[K]>,
  ): Promise<Tables[K]> {
    const pk = PRIMARY_KEYS[table] as string;
    const { data, error } = await this.client
      .from(toSnake(table))
      .update(rowToDb(patch as unknown as Record<string, unknown>))
      .eq(toSnake(pk), id)
      .select("*")
      .single();
    if (error) mapError(error);
    return rowFromDb(data as Record<string, unknown>) as unknown as Tables[K];
  }

  async updateWhere<K extends TableName>(
    table: K,
    where: Equality<Tables[K]>,
    patch: Partial<Tables[K]>,
  ): Promise<Tables[K][]> {
    let query = this.client
      .from(toSnake(table))
      .update(rowToDb(patch as unknown as Record<string, unknown>));
    for (const [k, v] of Object.entries(where)) {
      if (v === undefined) continue;
      query = v === null ? query.is(toSnake(k), null) : query.eq(toSnake(k), v);
    }
    const { data, error } = await query.select("*");
    if (error) mapError(error);
    return (data ?? []).map((r) => rowFromDb(r as Record<string, unknown>)) as unknown as Tables[K][];
  }

  async remove<K extends TableName>(table: K, id: string): Promise<void> {
    const pk = PRIMARY_KEYS[table] as string;
    const { error } = await this.client
      .from(toSnake(table))
      .delete()
      .eq(toSnake(pk), id);
    if (error) mapError(error);
  }

  async removeWhere<K extends TableName>(
    table: K,
    where: Equality<Tables[K]>,
  ): Promise<number> {
    let query = this.client.from(toSnake(table)).delete();
    for (const [k, v] of Object.entries(where)) {
      if (v === undefined) continue;
      query = v === null ? query.is(toSnake(k), null) : query.eq(toSnake(k), v);
    }
    const { data, error } = await query.select("*");
    if (error) mapError(error);
    return (data ?? []).length;
  }
}

export type SupabaseAccessMode = "requete" | "service";

export interface SupabaseAdapterOptions {
  url: string;
  /** Cle publishable, utilisee avec la session de l'utilisateur. */
  publishableKey: string;
  /** Cle secrete. Requise par le mode `service`, jamais exposee autrement. */
  secretKey?: string | undefined;
  mode: SupabaseAccessMode;
}

/**
 * Client lie aux cookies de la requete : la session de l'utilisateur voyage
 * avec chaque appel, et c'est elle qui renseigne `auth.uid()` en base.
 */
async function clientDeRequete(
  options: SupabaseAdapterOptions,
): Promise<SupabaseClient> {
  const store = await cookies();
  return createServerClient(options.url, options.publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (aPoser) => {
        try {
          for (const { name, value, options: opts } of aPoser) {
            store.set(name, value, opts as CookieOptions);
          }
        } catch {
          // Rendu d'un composant serveur : les cookies sont en lecture
          // seule. Le rafraichissement aura lieu a la prochaine action.
        }
      },
    },
  });
}

function clientDeService(options: SupabaseAdapterOptions): SupabaseClient {
  if (!options.secretKey) {
    throw new Error(
      "Le mode service requiert SUPABASE_SECRET_KEY. Cette cle contourne RLS : elle ne doit jamais etre exposee au navigateur.",
    );
  }
  return createClient(options.url, options.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createSupabaseAdapter(
  options: SupabaseAdapterOptions,
): DataAdapter {
  const obtenirClient = async (): Promise<SupabaseClient> =>
    options.mode === "service"
      ? clientDeService(options)
      : clientDeRequete(options);

  return {
    kind: "supabase",
    async read<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return fn(new SupabaseTx(await obtenirClient()));
    },
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      // Voir la note d'en-tete : l'atomicite reelle passe par `rpc`.
      return fn(new SupabaseTx(await obtenirClient()));
    },
    async rpc<N extends RpcName>(
      name: N,
      args: RpcMap[N]["args"],
    ): Promise<RpcMap[N]["result"]> {
      const client = await obtenirClient();
      const { data, error } = await client.rpc(
        name,
        rowToDb(args as Record<string, unknown>),
      );
      if (error) mapError(error);
      return rowFromDb(
        (data ?? {}) as Record<string, unknown>,
      ) as RpcMap[N]["result"];
    },
  };
}
