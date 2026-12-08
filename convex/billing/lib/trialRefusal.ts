import { v } from 'convex/values'

/** Why a free trial wasn't started: the card or the person already had one, the card is prepaid, or it isn't a card. */
export const trialRefusal = v.union(v.literal('not_card'), v.literal('card_used'), v.literal('person_used'), v.literal('prepaid_card'))
