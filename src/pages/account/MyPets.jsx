import { useCallback, useEffect, useState } from 'react'
import AccountLayout from '../../components/layout/AccountLayout.jsx'
import PetForm from '../../components/account/PetForm.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import { MAX_PETS } from '../../data/bookingRules.js'
import { createPet, deletePet, listMyPets, updatePet } from '../../lib/api/account.js'
import { toUserMessage } from '../../lib/errors.js'
import { sizeLabel, temperamentLabel } from '../../data/petOptions.js'

export default function MyPets() {
  const { user } = useAuth()
  const [pets, setPets] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [editing, setEditing] = useState(null) // pet id | 'new' | null
  const [confirmDelete, setConfirmDelete] = useState(null)
  const { enforced } = useBookingRules()
  // Same count as private.pet_count(); shown only once the list has loaded.
  const showLimit = enforced && !loading
  const limitReached = showLimit && pets.length >= MAX_PETS

  const load = useCallback(async () => {
    setError(null)
    try {
      setPets(await listMyPets(user.id))
    } catch (err) {
      setError(toUserMessage(err, 'We could not load your pets.'))
    } finally {
      setLoading(false)
    }
  }, [user.id])

  useEffect(() => {
    load()
  }, [load])

  const saved = async (text) => {
    setEditing(null)
    setMessage(text)
    await load()
  }

  const handleDelete = async (pet) => {
    setMessage(null)
    setError(null)
    try {
      await deletePet(pet.id)
      setConfirmDelete(null)
      await saved(`${pet.name} was removed.`)
    } catch (err) {
      setConfirmDelete(null)
      setError(toUserMessage(err))
    }
  }

  return (
    <AccountLayout>
      <div className="flex justify-between items-center gap-sm mb-md">
        <div>
          <p className="font-body-md text-body-md text-on-surface-variant">Pets saved here can be selected when you book.</p>
          {showLimit && (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              {pets.length} of {MAX_PETS} pets
            </p>
          )}
        </div>
        {editing !== 'new' && (
          <Button
            variant="primary"
            className="py-3"
            disabled={limitReached}
            aria-describedby={limitReached ? 'petLimit' : undefined}
            onClick={() => setEditing('new')}
          >
            <Icon name="add" /> Add Pet
          </Button>
        )}
      </div>

      {limitReached && (
        <Alert tone="info" className="mb-md">
          <span id="petLimit">
            You have {MAX_PETS} saved pets, the most an account can have. To add another, remove a pet you no longer need (pets
            with booking history can&apos;t be removed) or edit an existing one.
          </span>
        </Alert>
      )}

      {message && <Alert tone="success" className="mb-md">{message}</Alert>}
      {error && <Alert tone="error" className="mb-md">{error}</Alert>}

      {editing === 'new' && (
        <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md mb-md">
          <h2 className="font-headline-sm text-headline-sm text-primary mb-md">New pet</h2>
          <PetForm
            submitLabel="Add Pet"
            onSave={async (values) => {
              await createPet(values)
              await saved(`${values.name.trim()} was added.`)
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading your pets…" />
      ) : pets.length === 0 && editing !== 'new' ? (
        <div className="bg-surface-container-lowest rounded-xl ambient-shadow p-lg text-center flex flex-col items-center gap-sm">
          <Icon name="pets" className="text-secondary text-[40px]" />
          <p className="font-body-md text-body-md text-on-surface-variant">You haven&apos;t saved any pets yet.</p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
          {pets.map((pet) => (
            <li key={pet.id} className="bg-surface-container-lowest rounded-xl shadow-soft p-md">
              {editing === pet.id ? (
                <PetForm
                  initial={pet}
                  onSave={async (values) => {
                    const updated = await updatePet(pet.id, values)
                    if (!updated) throw new Error('This pet can no longer be edited.')
                    await saved(`${updated.name} was updated.`)
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <>
                  <div className="flex items-start justify-between gap-sm mb-sm">
                    <div className="flex items-center gap-sm">
                      <div className="w-12 h-12 rounded-full bg-surface-variant flex items-center justify-center">
                        <Icon name="pets" className="text-outline" />
                      </div>
                      <div>
                        <h2 className="font-headline-sm text-headline-sm text-on-surface">{pet.name}</h2>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">
                          {[pet.breed, sizeLabel(pet.size), pet.age && `${pet.age} yrs`].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-xs">
                      <button type="button" aria-label={`Edit ${pet.name}`} onClick={() => setEditing(pet.id)} className="p-xs text-secondary hover:text-primary">
                        <Icon name="edit" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${pet.name}`}
                        onClick={() => setConfirmDelete(pet.id)}
                        className="p-xs text-on-surface-variant hover:text-error"
                      >
                        <Icon name="delete" />
                      </button>
                    </div>
                  </div>
                  {temperamentLabel(pet.temperament) && (
                    <p className="font-body-sm text-body-sm text-on-surface-variant">Temperament: {temperamentLabel(pet.temperament)}</p>
                  )}
                  {pet.notes && <p className="font-body-sm text-body-sm text-on-surface-variant mt-xs">Notes: {pet.notes}</p>}
                  {confirmDelete === pet.id && (
                    <div className="mt-md pt-md border-t border-surface-variant space-y-sm">
                      <p className="font-body-sm text-body-sm text-on-surface">
                        Remove {pet.name}? Pets with booking history can&apos;t be removed.
                      </p>
                      <div className="flex gap-sm justify-end">
                        <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                          Keep
                        </Button>
                        <Button variant="primary" className="py-3" onClick={() => handleDelete(pet)}>
                          Remove
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </AccountLayout>
  )
}
