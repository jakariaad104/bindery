import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import type { ReactNode } from 'react'

export function SortableGrid<T extends { id: string }>({ items, onReorder, label, children }: {
  items: T[]; onReorder: (items: T[]) => void; label: (item: T) => string; children: (item: T, index: number) => ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
      if (!over || active.id === over.id) return
      const position = (id: unknown) => items.findIndex((item) => item.id === id)
      onReorder(arrayMove(items, position(active.id), position(over.id)))
    }}>
      <SortableContext items={items} strategy={rectSortingStrategy}>
        <ol className="pages sortable">
          {items.map((item, index) => <Card key={item.id} id={item.id} label={label(item)}>{children(item, index)}</Card>)}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

function Card({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li ref={setNodeRef} data-dragging={isDragging} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" className="grip" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${label}`}>
        <GripVertical aria-hidden size={18} />
      </button>
      {children}
    </li>
  )
}
