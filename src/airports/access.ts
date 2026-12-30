/**
 * Who may do what with simulators (payload decision 0007). Every signed-in CMS account reads them,
 * people with `airports:editor` and the CMS admin write them, and nobody deletes one: a simulator
 * leaves use by being retired.
 */
import type { CollectionConfig } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'

export const AIRPORTS_EDITOR = 'airports:editor'

export const simulatorAccess: CollectionConfig['access'] = {
  read: ({ req }) => Boolean(req.user),
  create: ({ req }) => mayActAs(req.user as RoleHolder, AIRPORTS_EDITOR),
  update: ({ req }) => mayActAs(req.user as RoleHolder, AIRPORTS_EDITOR),
  delete: () => false,
}
