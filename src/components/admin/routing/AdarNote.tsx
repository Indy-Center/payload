import React from 'react'

/** The note on a route that came from the ADAR file (routing decision 0004). */
export function AdarNote() {
  return (
    <p>
      This route came from the ADAR file. The next ADAR upload overwrites everything here except the
      admin comment.
    </p>
  )
}
