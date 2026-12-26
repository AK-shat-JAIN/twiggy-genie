# Walkthrough

1. Start with the guest profile. Set peanut as an allergen. Ask for spicy vegetarian food under ₹300 within 30 minutes. Expand the trace and compare dish, total and ETA with the cart.
2. Edit quantity. A previous preview must become unusable. Show the version check in store.js and the preview and placement cases in commerce.js. Explain how two simultaneous checkouts can both read a preview but only one write matches its version.
3. Show how chat.js asks for a dish when “make it two” has no cart context. With a cart it checks price, changes quantity and previews again. Explicit yes is handled before model invocation.
4. Discuss #7. A broad vegetarian dinner request picked up a literal filter from Gemini and returned no results in the first production run. The agent now recognizes common broad meal phrases and lets the catalogue apply dietary, price and allergy constraints without requiring a matching dish name. Compare this with #5. Ten portions conflicted with a ₹400 profile. The budget stays binding. A separate test in safety.js now checks the high-value path with a ₹5,000 budget. A useful next improvement would show the nearest affordable quantity and ask whether to change the request.
5. Show R007 in the source data, then call get_menu. The description is omitted. Run npm test and npm run eval. Explain which metrics are measured locally and why they do not predict every hidden task.

## Three-line submission draft

Twiggy Genie finds meals across six Indian cities, checks dietary restrictions and previews orders before checkout.
A Node.js service shares eight typed MCP tools between external assistants and a streaming web chat, with Neon PostgreSQL storage and Gemini search and voice transcription.
Next I’d improve affordable substitutions, expand multilingual tests and add group carts.
