# TravelEase

Travel planning for international and local Travelers visiting Philippine LGU destinations, built around real local businesses.

## Language

### People

**Traveler**:
A person who plans and takes trips, using the mobile app.
_Avoid_: User (too generic), tourist, customer

**Traveler Type**:
Whether a **Traveler** describes themselves as local (living in the Philippines) or international (visiting from abroad), or doesn't say. It is never their nationality.
_Avoid_: Nationality, foreigner, citizenship

**Business Owner**:
A person who claims and manages one or more **Businesses**.
_Avoid_: Merchant, vendor

**LGU Admin**:
A local government unit staff member who registers and approves **Businesses** in their area.

### Planning

**Trip Request**:
What a **Traveler** asks the **Itinerary Generator** for: destination, dates, budget range, party size, interests and optional **Traveler Type**.
_Avoid_: Prompt, query, preferences form

**Itinerary Generator**:
The capability that turns a **Trip Request** into a **Draft** **Travel Plan** made only of real **Businesses**.
_Avoid_: AI planner, chatbot, trip AI

**Slot**:
A fixed position in a generated day (lodging, breakfast, morning activity, lunch, afternoon activity, dinner) that the **Itinerary Generator** fills with one **Activity**.
_Avoid_: Time block, step

**Candidate**:
A **Business** that passed the hard filters for a **Slot** and can be picked to fill it.
_Avoid_: Option, result

**Low-Confidence Pick**:
An **Activity** the **Itinerary Generator** created with weak certainty, shown to the **Traveler** with alternative **Candidates** to swap in.
_Avoid_: Bad pick, uncertain activity

**Keep Rate**:
The share of an **Itinerary Generator**'s **Activities** still in the **Travel Plan** when the **Traveler** makes it Active; the measure of generator quality.

**Travel Plan**:
A traveler's trip: a named, dated set of **Activities** that moves through Draft, Active, Completed or Cancelled.
_Avoid_: Trip, itinerary (as a stored object)

**Draft**:
The initial, editable state of a **Travel Plan**, before it is made Active.

**Activity**:
One stop inside a **Travel Plan**, usually at a **Business**, on a target date.
_Avoid_: Item, stop, event

**Business**:
A local establishment (lodging, food, attraction, etc.) listed in TravelEase that an **Activity** can point to.
_Avoid_: Listing, place, POI
