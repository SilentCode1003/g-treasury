const env = require('../database/config/env')

const requestSlink = async (endpoint, params) => {
  if (!env.SLINK_API || !env.SLINK_TOKEN) {
    const error = new Error('Report forms service is not configured.')
    error.statusCode = 503
    throw error
  }

  const url = new URL(endpoint, `${env.SLINK_API.replace(/\/+$/, '')}/`)
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value))
    }
  })

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${env.SLINK_TOKEN}`,
    },
  })

  if (!response.ok) {
    const error = new Error(`Slink report API returned HTTP ${response.status}.`)
    error.statusCode = 502
    throw error
  }

  return response.json()
}

const respondWithReportError = (res, error, message) => {
  console.error(message, error)
  return res.status(error.statusCode || 502).json({
    success: false,
    message:
      error.statusCode === 503
        ? error.message
        : 'Unable to retrieve report data from the report service.',
  })
}

const getReportForms = async (req, res) => {
  try {
    const result = await requestSlink('forms', {
      include_schema: false,
      search: '',
    })
    const forms = result?.data?.forms

    if (!Array.isArray(forms)) {
      const error = new Error('Slink returned an invalid forms response.')
      error.statusCode = 502
      throw error
    }

    return res.status(200).json({
      success: true,
      data: {
        total_forms: result.data.total_forms ?? forms.length,
        forms,
      },
    })
  } catch (error) {
    return respondWithReportError(res, error, 'Error fetching report forms:')
  }
}

const getReportByForm = async (req, res) => {
  const { date_from: dateFrom, date_to: dateTo, form_id: formId } = req.query
  const parsedFormId = Number(formId)

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom || '') ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateTo || '') ||
    !Number.isInteger(parsedFormId) ||
    parsedFormId < 1
  ) {
    return res.status(400).json({
      success: false,
      message: 'Valid date_from, date_to, and form_id parameters are required.',
    })
  }

  try {
    const result = await requestSlink('by-form', {
      date_from: dateFrom,
      date_to: dateTo,
      form_id: parsedFormId,
    })
    const tickets = result?.data?.tickets

    if (!Array.isArray(tickets)) {
      const error = new Error('Slink returned an invalid ticket report response.')
      error.statusCode = 502
      throw error
    }

    return res.status(200).json({
      success: true,
      data: result.data,
    })
  } catch (error) {
    return respondWithReportError(res, error, 'Error fetching report by form:')
  }
}

module.exports = { getReportForms, getReportByForm }
