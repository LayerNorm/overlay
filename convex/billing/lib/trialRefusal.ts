import { v } from 'convex/values'

/** Why a free trial wasn't started: the card or the person already had one, or the card is prepaid. */
export const trialRefusal = v.union(v.literal('card_used'), v.literal('person_used'), v.literal('prepaid_card'))
