import { describe, expect, it } from 'vitest'

import { PROJECT_TYPES } from './deepnote-file-schema'
import { getProjectType, isSingleNotebookProjectType } from './project-type'

describe('getProjectType', () => {
  it.each(['standard', 'notebook', 'agent', 'data_app', 'streamlit_app'])(
    'returns %s for a project of that type',
    type => {
      expect(getProjectType({ type })).toBe(type)
    }
  )

  it.each([
    ['an absent', {}],
    ['an empty', { type: '' }],
    ['an unknown', { type: 'future_kind' }],
  ])('returns standard for %s type', (_, project) => {
    expect(getProjectType(project)).toBe('standard')
  })
})

describe('isSingleNotebookProjectType', () => {
  it('treats standard as the only type that can hold several notebooks', () => {
    expect(PROJECT_TYPES.filter(type => !isSingleNotebookProjectType(type))).toEqual(['standard'])
  })
})
