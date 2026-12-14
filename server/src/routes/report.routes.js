const express = require('express')
const { getReportForms, getReportByForm } = require('../controllers/report.controller')

const reportRouter = express.Router()

reportRouter.get('/forms', getReportForms)
reportRouter.get('/by-form', getReportByForm)

module.exports = { reportRouter }
