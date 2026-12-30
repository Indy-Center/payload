/**
 * Who may do what with partners and their categories (community-website decision 0001). People
 * with `partners:editor` and the CMS admin do everything; nobody else may write either through the
 * API. Those who fill in an airport's scenery also read partners, to pick one (payload decision
 * 0007). The community site reads them through `GET /api/community/partners` alone, so the CMS
 * decides what reaches it and drafts never leak.
 */
import type { Access, CollectionConfig } from 'payload'
import { AIRPORTS_EDITOR, airportsNaming } from '@/airports/access'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { PUBLISHED } from './publishing'

export const PARTNERS_EDITOR = 'partners:editor'

const editorsOnly: Access = ({ req }) => mayActAs(req.user as RoleHolder, PARTNERS_EDITOR)

/**
 * Partners editors read every partner. Airports editors, and the people an airport names, read the
 * published ones.
 */
const readsPartners: Access = async ({ req }) => {
  const user = req.user as RoleHolder
  if (mayActAs(user, PARTNERS_EDITOR)) return true
  const picksScenery = mayActAs(user, AIRPORTS_EDITOR) || Boolean(await airportsNaming(req))
  return picksScenery ? PUBLISHED : false
}

export const partnersAccess: CollectionConfig['access'] = {
  read: editorsOnly,
  create: editorsOnly,
  update: editorsOnly,
  delete: editorsOnly,
}

/** As `partnersAccess`, which the categories keep, with the scenery's readers added. */
export const partnerAccess: CollectionConfig['access'] = { ...partnersAccess, read: readsPartners }

/** Keeps the admin's Partners pages from those who read partners only to pick one. */
export const hiddenFromReaders = ({ user }: { user: unknown }) =>
  !mayActAs(user as RoleHolder, PARTNERS_EDITOR)
