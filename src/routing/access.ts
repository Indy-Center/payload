/**
 * Who may do what with routes, aircraft classes and airports (routing decision 0001). People with
 * `routing:editor` and the CMS admin do everything; nobody else may read or write them through the
 * CMS's API.
 */
import type { Access, CollectionConfig } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'

export const ROUTING_EDITOR = 'routing:editor'

export const editorsOnly: Access = ({ req }) => mayActAs(req.user as RoleHolder, ROUTING_EDITOR)

export const routingAccess: CollectionConfig['access'] = {
  read: editorsOnly,
  create: editorsOnly,
  update: editorsOnly,
  delete: editorsOnly,
}
