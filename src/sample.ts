import { makeNote, type Library } from './model'

export function makeStarterLibrary(): Library {
  const personal = 'sample-personal'
  const work = 'sample-work'
  const now = new Date('2025-01-18T12:00:00Z')
  const rows = [
    { title: 'A slower morning', body: 'A small reset for the days ahead.\nLess rush, a bit more space.', folderId: personal, days: 0 },
    { title: 'Project notes', body: 'Initial ideas and next steps for the new project.', folderId: work, days: 2 },
    { title: 'Reading list', body: 'Books to look for on the next library trip.', folderId: personal, days: 4 },
    { title: 'Trip planning', body: 'Ideas, dates, and a rough itinerary.', folderId: personal, days: 7 },
    { title: 'Monthly focus', body: 'Three priorities for this month. Leave space between them.', folderId: work, days: 3, pinned: true },
  ]
  const notes = rows.map(({ days, ...row }, index) => {
    const day = new Date(now)
    day.setDate(day.getDate() - days)
    return { ...makeNote(row.folderId), ...row, id: 'sample-note-' + index, createdAt: day.valueOf(), updatedAt: day.valueOf() }
  })
  const morning = notes[0]
  if (morning) {
    morning.tasks = [
      { id: 'sample-task-1', text: 'Make coffee and sit for a few minutes', checked: true },
      { id: 'sample-task-2', text: 'Write a quick plan for today', checked: false },
      { id: 'sample-task-3', text: 'Keep my phone away until after breakfast', checked: false },
    ]
  }
  return { folders: [{ id: personal, name: 'Personal' }, { id: work, name: 'Work' }], notes }
}
