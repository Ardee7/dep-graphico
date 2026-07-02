# Dep Graphico

A React web app for mapping dependencies between microservices, systems, or any named units.

## Run Locally

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Import Formats

Text:

```text
security → referencedata, transactionlogging
transactionlogging → security, transactionlogging(self-audit)
appointmentbooking → accounts, QMS(ext), Mulesoft(ext)
```

JSON:

```json
{
  "units": [
    {
      "name": "security",
      "dependencies": [{ "name": "referencedata", "label": "", "external": false }],
      "highRisk": true,
      "external": false
    }
  ]
}
```

## Features

- Paste dependency text and render a diagram.
- Add, edit, remove, and filter units.
- Mark units as high risk.
- Select a unit to assess upstream and downstream connections.
- Build a flow by clicking units in sequence, then save and reselect it.
- Track external dependencies with `(ext)`.
- Export as text, JSON, or CSV, then download the current export.
