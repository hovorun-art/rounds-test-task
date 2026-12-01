import { Prisma } from '../../generated/prisma/client.js';

const FILTERED_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

type Delegate = { update(args: unknown): Promise<unknown>; updateMany(args: unknown): Promise<unknown> };

/**
 * Soft delete for every model (see "Rules in the server" in .claude/rules/backend.md): reads and writes see only rows
 * that are not deleted unless their filter names `deletedAt`, and `delete` sets `deletedAt` instead of removing the row.
 */
export const softDelete = Prisma.defineExtension((client) =>
  client.$extends({
    name: 'softDelete',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const where = (args as { where?: Record<string, unknown> }).where ?? {};
          const notDeleted = 'deletedAt' in where ? where : { ...where, deletedAt: null };
          const delegate = (client as unknown as Record<string, Delegate>)[model.charAt(0).toLowerCase() + model.slice(1)]!;
          if (operation === 'delete') {
            return delegate.update({ where: notDeleted, data: { deletedAt: new Date() } });
          }
          if (operation === 'deleteMany') {
            return delegate.updateMany({ where: notDeleted, data: { deletedAt: new Date() } });
          }
          if (FILTERED_OPERATIONS.has(operation)) {
            return query({ ...args, where: notDeleted } as typeof args);
          }
          return query(args);
        },
      },
    },
  }),
);
