'use client'
import React, { useId } from 'react'
import type { FormState, JSONFieldClientComponent } from 'payload'
import {
  FieldDescription,
  FieldError,
  FieldLabel,
  ReactSelect,
  useField,
  useFormFields,
  type ReactSelectOption,
} from '@payloadcms/ui'

type Chip = ReactSelectOption<string> & { label: string; removed?: boolean }

/** The lesson plan's resource rows as the form holds them now, saved or not. */
function resourceRows(fields: FormState): Chip[] {
  return (fields.resources?.rows ?? []).map((row, index) => {
    const title = fields[`resources.${index}.title`]?.value
    // An untitled row reads as its own heading in the form does.
    const name =
      typeof title === 'string' && title.trim()
        ? title.trim()
        : `Resource ${String(index + 1).padStart(2, '0')}`
    const teacherOnly = fields[`resources.${index}.teacherOnly`]?.value === true
    return { value: row.id, label: teacherOnly ? `${name} 🔒` : name }
  })
}

/** A chip's text, in Payload's own markup, struck through for a removed resource. */
const ChipLabel = ({ data }: { data: Chip }) => (
  <div className="multi-value-label" title={data.label}>
    <div className="multi-value-label__text">{data.removed ? <s>{data.label}</s> : data.label}</div>
  </div>
)

/**
 * An outline item's resources, picked from this lesson plan's own (decision 0078) and kept as
 * their rows' ids, in the order picked. Every level of the outline uses it. It lists the form's
 * rows rather than the saved ones, so a resource just added can be picked. A pick whose row has
 * been removed shows as "Removed resource" until the save drops it.
 */
export const OutlineResourcePicker: JSONFieldClientComponent = (props) => {
  const { field, path: pathFromProps, readOnly } = props
  const { value, setValue, path, showError, disabled } = useField<string[] | null>({
    potentiallyStalePath: pathFromProps,
  })
  const rows = useFormFields(([fields]) => resourceRows(fields))
  const inputId = useId()

  const picks = Array.isArray(value) ? value : []
  const chips = picks.map(
    (id): Chip =>
      rows.find((row) => row.value === id) ?? {
        value: id,
        label: 'Removed resource',
        removed: true,
      },
  )

  return (
    <div className="field-type outline-resource-picker">
      <FieldLabel htmlFor={inputId} label={field.label} path={path} />
      <div className="field-type__wrap">
        <FieldError path={path} showError={showError} />
        <ReactSelect
          inputId={inputId}
          components={{ MultiValueLabel: ChipLabel }}
          disabled={Boolean(readOnly || disabled)}
          isClearable={false}
          isMulti
          options={rows}
          showError={showError}
          value={chips}
          onChange={(picked) =>
            setValue((Array.isArray(picked) ? picked : []).map((chip) => String(chip.value)))
          }
        />
      </div>
      <FieldDescription description={field.admin?.description} path={path} />
    </div>
  )
}
