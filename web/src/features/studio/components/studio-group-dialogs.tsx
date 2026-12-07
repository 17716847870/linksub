/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

import type { StudioGroup } from '../types'

type CreateStudioGroupDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  isSubmitting: boolean
  onSubmit: (data: { name: string; description: string }) => Promise<void>
}

export function CreateStudioGroupDialog(props: CreateStudioGroupDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setName('')
      setDescription('')
    }
    props.onOpenChange(open)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    await props.onSubmit({
      name: name.trim(),
      description: description.trim(),
    })
    setName('')
    setDescription('')
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={t('New group')}
      description={t('Organize your generated images and videos into folders.')}
      contentClassName='sm:max-w-md'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => handleOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='studio-create-group-form'
            disabled={props.isSubmitting || !name.trim()}
          >
            {t('Create')}
          </Button>
        </>
      }
    >
      <form
        id='studio-create-group-form'
        onSubmit={(event) => void handleSubmit(event)}
        className='space-y-4'
      >
        <Field>
          <FieldLabel htmlFor='studio-group-name'>{t('Group name')}</FieldLabel>
          <Input
            id='studio-group-name'
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('e.g. Product ads, Character concepts')}
            maxLength={100}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor='studio-group-desc'>
            {t('Description')}
          </FieldLabel>
          <Input
            id='studio-group-desc'
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('Optional notes for this group')}
            maxLength={500}
          />
        </Field>
      </form>
    </Dialog>
  )
}

type ManageStudioGroupsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  groups: StudioGroup[]
  isSubmitting: boolean
  onUpdate: (
    id: number,
    data: { name: string; description: string }
  ) => Promise<void>
  onDelete: (id: number) => Promise<void>
}

export function ManageStudioGroupsDialog(props: ManageStudioGroupsDialogProps) {
  const { t } = useTranslation()
  const [editingGroup, setEditingGroup] = useState<StudioGroup | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [deletingGroup, setDeletingGroup] = useState<StudioGroup | null>(null)

  const startEdit = (group: StudioGroup) => {
    setEditingGroup(group)
    setEditName(group.name)
    setEditDescription(group.description)
  }

  const handleSaveEdit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editingGroup || !editName.trim()) return
    await props.onUpdate(editingGroup.id, {
      name: editName.trim(),
      description: editDescription.trim(),
    })
    setEditingGroup(null)
  }

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={(open) => {
          if (!open) setEditingGroup(null)
          props.onOpenChange(open)
        }}
        title={t('Edit groups')}
        description={t(
          'Rename or delete custom groups. Deleting a group moves its records back to the default group.'
        )}
        contentClassName='sm:max-w-lg'
        footer={
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        }
      >
        {props.groups.length === 0 ? (
          <p className='text-muted-foreground py-6 text-center text-sm'>
            {t('No custom groups yet. Create one to organize your creations.')}
          </p>
        ) : (
          <div className='space-y-2'>
            {props.groups.map((group) => {
              const isEditing = editingGroup?.id === group.id
              if (isEditing) {
                return (
                  <form
                    key={group.id}
                    onSubmit={(event) => void handleSaveEdit(event)}
                    className='bg-muted/40 space-y-3 rounded-lg border p-3'
                  >
                    <Input
                      aria-label={t('Group name')}
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      maxLength={100}
                      required
                    />
                    <Input
                      aria-label={t('Description')}
                      value={editDescription}
                      onChange={(event) =>
                        setEditDescription(event.target.value)
                      }
                      placeholder={t('Optional notes for this group')}
                      maxLength={500}
                    />
                    <div className='flex justify-end gap-2'>
                      <Button
                        type='button'
                        size='sm'
                        variant='ghost'
                        onClick={() => setEditingGroup(null)}
                      >
                        {t('Cancel')}
                      </Button>
                      <Button
                        type='submit'
                        size='sm'
                        disabled={props.isSubmitting || !editName.trim()}
                      >
                        {t('Save')}
                      </Button>
                    </div>
                  </form>
                )
              }
              return (
                <div
                  key={group.id}
                  className='flex items-center justify-between gap-3 rounded-lg border p-3'
                >
                  <div className='min-w-0 flex-1'>
                    <div className='flex items-center gap-2'>
                      <span className='truncate text-sm font-medium'>
                        {group.name}
                      </span>
                      <Badge variant='secondary' className='text-xs'>
                        {group.item_count}
                      </Badge>
                    </div>
                    {group.description && (
                      <p className='text-muted-foreground mt-0.5 truncate text-xs'>
                        {group.description}
                      </p>
                    )}
                  </div>
                  <div className='flex shrink-0 items-center gap-1'>
                    <Button
                      type='button'
                      size='icon-sm'
                      variant='ghost'
                      aria-label={`${t('Edit')} ${group.name}`}
                      onClick={() => startEdit(group)}
                    >
                      <Pencil className='size-3.5' aria-hidden='true' />
                    </Button>
                    <Button
                      type='button'
                      size='icon-sm'
                      variant='ghost'
                      className='text-destructive hover:text-destructive'
                      aria-label={`${t('Delete')} ${group.name}`}
                      onClick={() => setDeletingGroup(group)}
                    >
                      <Trash2 className='size-3.5' aria-hidden='true' />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={deletingGroup !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingGroup(null)
        }}
        title={t('Delete group?')}
        desc={t(
          'Records in "{{name}}" will be moved to the default group and will not be deleted.',
          { name: deletingGroup?.name ?? '' }
        )}
        confirmText={t('Delete')}
        destructive
        isLoading={props.isSubmitting}
        handleConfirm={async () => {
          if (!deletingGroup) return
          await props.onDelete(deletingGroup.id)
          setDeletingGroup(null)
        }}
      />
    </>
  )
}
