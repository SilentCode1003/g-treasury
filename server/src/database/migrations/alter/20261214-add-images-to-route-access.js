'use strict'

module.exports = {
  async up(queryInterface) {
    const [accessRecords] = await queryInterface.sequelize.query(
      `SELECT ma_id FROM master_access`,
    )

    if (!accessRecords || accessRecords.length === 0) {
      return
    }

    const routeAccessData = accessRecords.map((access) => ({
      mra_access_id: access.ma_id,
      mra_name: 'images',
      mra_status: 'Full Access',
    }))

    await queryInterface.bulkInsert('master_route_access', routeAccessData, {
      ignoreDuplicates: true,
    })
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('master_route_access', {
      mra_name: 'images',
    }, {})
  },
}
