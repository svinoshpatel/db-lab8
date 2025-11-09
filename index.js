import { Client } from 'pg';
import { program } from 'commander';
import 'dotenv/config';
import { checkbox, select, input } from '@inquirer/prompts';

const client = new Client({
	host: process.env.DB_HOST, 
	user: process.env.DB_USER,
	password: process.env.DB_PASSWORD,
	database: process.env.DB_NAME,
});

program
	.name('hsql')
	.description('PostgreSQL command line interface')
	.version('1.0.0');

program.command('desc')
	.description('Describe database/table structure')
	.argument('[table]',
		'table to describe, if omit — shows database structure')
	.action(async (table) => {
		try {
			await client.connect();
			if (!table) {
				const result = await client.query(
					`SELECT
						tablename AS table_name
					FROM
						pg_tables
					WHERE
						schemaname = 'public'`,
				);
				console.table(result.rows);
			} else {
				const result = await client.query(
					`SELECT
						column_name,
						data_type,
						character_maximum_length,
						is_nullable,
						column_default
					FROM
						information_schema.columns
					WHERE
						table_name = $1`,
					[table],
				);

				if (result.rows.length === 0) {
					console.error(`error: relation "${table}" does not exist`);
					process.exit(1);
				};

				console.table(result.rows);
			};
		} catch (err) {
			errorHandler(err);
		} finally {
			await client.end();
		};
	});

program.command('query')
	.description('Make a custom query')
	.argument('<query>', 'Query to make')
	.action(async (query) => {
		try {
			await client.connect();
			const firstWord = query.toLowerCase().split(' ').at(0);
			const result = await client.query(query);
			if (firstWord === 'select')
				console.table(result.rows);
			else
				console.log(
					`${result.command} ${result.oid} ${result.rowCount}`
				);
		} catch (err) {
			errorHandler(err);
		} finally {
			await client.end();
		};
	});

program.command('menu')
	.description('Open interactive menu')
	.action(
		async () => {
			await client.connect();
			const tableChoices = await getTables();
			const operation = await select({
				message:'Choose operation to perform',
				choices: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
			});
			const table = await select({
				message: 'Choose table',
				choices: tableChoices,
			});

			switch (operation) {
				case 'SELECT':
					await handleSelect(table);
					break;
				case 'INSERT':
					await handleInsert(table);
					break;
				case 'UPDATE':
					await handleUpdate(table);
					break;
				case 'DELETE':
					await handleDelete(table);
					break;
			};
			process.exit(0);
		}
	);

program.parse();

function errorHandler(err) {
	if (err.code === 'ECONNREFUSED')
		console.error('error: cannot connect to database');
	else
		console.error(`error: ${err.message}`);
	process.exit(1);
};

async function getTables() {
	try {
		const result = await client.query(
			`SELECT
				tablename AS table_name
			FROM
				pg_tables
			WHERE
				schemaname = 'public'`,
		);
		const tableChoices = result.rows.map(
			row => row.table_name
		);
		return tableChoices;
	} catch (err) {
		errorHandler(err);
	};
};

async function getColumnNames(table) {
	try {
		const result = await client.query(
			`SELECT
				column_name
			FROM
				information_schema.columns
			WHERE
				table_name = $1`,
			[table],
		);
		const columnChoices = result.rows.map(
			row => row.column_name
		);
		return columnChoices;
	} catch (err) {
		errorHandler(err);
	};
};

async function buildWhereCondition(table, paramsOffset = 0) {
	const columnChoices = await getColumnNames(table);
	const selectedColumns = await checkbox({
		message: `Select columns for WHERE condition (press enter to skip)`,
		choices: columnChoices,
		pageSize: 15
	});

	if (selectedColumns.length === 0)
		return { whereClause: '', whereParams: [] };

	const operators = [
		'=', '!=', '<', '<=', '>', '>=', 'LIKE', 'IS NULL', 'IS NOT NULL'
	];
	const conditions = [];
	const params = [];

	for (const col of selectedColumns) {
		const operator = await select({
			message: `Select operator for ${col}`,
			choices: operators
		});
		let condition;
		if (operator === 'IS NULL' || operator === 'IS NOT NULL') {
			condition = `${col} ${operator}`;
		} else {
			const value = await input({
				message: `Enter value for ${col} ${operator}`
			});
			conditions.push({
				text: `${col} ${operator} $${paramsOffset + params.length + 1}`,
				value,
			});
		};
		if (operator === 'IS NULL' || operator === 'IS NOT NULL')
			conditions.push({ text: condition });
		else
			params.push(conditions[conditions.length - 1].value);
	};

	const whereClause = `WHERE ${conditions.map(c => c.text).join(' AND ')}`;

	return { whereClause, whereParams: params };
};

async function handleSelect(table) {
	const columnChoices = await getColumnNames(table);
	const columns = await checkbox({
		message: 'Select columns',
		choices: columnChoices,
		loop: false,
		required: true,
		pageSize: 15
	});

	const addWhere = await select({
		message: 'Add WHERE condition?',
		choices: ['No', 'Yes']
	});
	
	let query = `SELECT ${columns.join(', ')} FROM ${table}`;
	let params = [];

	if (addWhere === 'Yes') {
		const whereCondition = await buildWhereCondition(table);
		query += ` ${whereCondition.whereClause}`;
		params = whereCondition.whereParams;
	};

	try {
		const result = await client.query(query, params);
		console.table(result.rows);
	} catch (err) {
		errorHandler(err);
	};
};

async function handleInsert(table) {
	const columnChoices = await getColumnNames(table);
	const colChoicesFiltered = columnChoices.filter(col => col !== 'id');	
	
	const values = {};
	for (const col of colChoicesFiltered) {
		const value = await input({
			message: `Value for ${col} (leave empty for NULL)`,
		});
		values[col] = value === '' ? null : value;
	};

	const filteredColumns = Object.keys(values).filter(
		col => values[col] !== null
	);
	const placeholders = filteredColumns.map((_, idx) => `$${idx + 1}`);
	const params = filteredColumns.map(col => values[col]);

	const query = `INSERT INTO ${table} (${filteredColumns.join(', ')})
		VALUES (${placeholders.join(', ')})`;

	try {
		const result = await client.query(query, params);
		console.log(`Inserted ${result.rowCount} row(s)`);
	} catch (err) {
		errorHandler(err);
	};
};

async function handleUpdate(table) {
	const columnChoices = await getColumnNames(table);
	const colChoicesFiltered = columnChoices.filter(col => col !== 'id');	
	const columnsToUpdate = await checkbox({
		message: 'Select columns to update',
		choices: colChoicesFiltered,
		loop: false,
		required: true,
		pageSize: 15
	});

	const newValues = {};
	for (const col of columnsToUpdate) {
		const value = await input({
			message: `New value for ${col} (leave empty for NULL)`
		});
		newValues[col] = value === '' ? null : value;
	};

	const whereCondition = await buildWhereCondition(table, columnsToUpdate.length);

	const setClauses = [];
	const params = [];
	let paramIdx = 1;
	for (const col of columnsToUpdate) {
		setClauses.push(`${col} = $${paramIdx++}`);
		params.push(newValues[col]);
	};

	for (const p of whereCondition.whereParams)
		params.push(p);

	const query = `UPDATE ${table} SET ${setClauses.join(', ')}
		${whereCondition.whereClause}`;

	try {
		const result = await client.query(query, params);
		console.log(`Updated ${result.rowCount} row(s)`);
	} catch (err) {
		errorHandler(err);
	};
};

async function handleDelete(table) {
	const whereCondition = await buildWhereCondition(table);

	const query = `DELETE FROM ${table} ${whereCondition.whereClause}`;

	try {
		const result = await client.query(query, whereCondition.whereParams);
		console.log(`Deleted ${result.rowCount} row(s)`);
	} catch (err) {
		errorHandler(err);
	};
};
