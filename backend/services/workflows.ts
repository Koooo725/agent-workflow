//引入数据库查询函数
import { query } from "../db/pool.ts";

//后端返回的workflow数据格式
export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  nodes: unknown[];
  edges: unknown[];
  createdAt: string;
  updatedAt: string;
}

//讲数据库查询结果的行数据转换成前端需要的对象格式，解决数据库字段名和前端字段名不一致的问题
function mapWorkflowRow(row: any): WorkflowRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    nodes: row.nodes_json || [],
    edges: row.edges_json || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

//创建一个workflow，将前端传来的数据转换成数据库需要的格式，执行插入操作，并返回插入后的数据
export async function createWorkflow(input: {
  name: string;
  description?: string;
  nodes: unknown[];
  edges: unknown[];
}) {
  const result = await query(
    //向workflows表插入一条新纪录，name descript... 插入完成后讲这条记录完整返回
    //values ($1, $2, $3::jsonb, $4::jsonb)表示使用参数化查询，$1、$2等是占位符，后面会传入具体的值，这样可以防止SQL注入攻击
    //returning *表示返回插入的整行数据，数据库会自动生成id、created_at、updated_at等字段
    `
    insert into workflows (name, description, nodes_json, edges_json)
    values ($1, $2, $3::jsonb, $4::jsonb)
    returning *
    `,
    [
      input.name,
      input.description || "",
      JSON.stringify(input.nodes),
      JSON.stringify(input.edges),
    ],
  );

  return mapWorkflowRow(result.rows[0]);
}

//查询所有workflow，按照更新时间降序排列，返回一个workflow对象数组
export async function listWorkflows() {
  const result = await query(
    `
    select *
    from workflows
    order by updated_at desc
    `,
  );

  //将查询结果的每一行数据转换成workflowrecord
  return result.rows.map(mapWorkflowRow);
}

//根据一个id查询workflow
export async function getWorkflowById(id: string) {
  const result = await query(
    `
    select *
    from workflows
    where id = $1
    `,
    //[id]对应$1，占位符的值，这样可以防止SQL注入攻击
    [id],
  );

  //如果数据库中没有这个id，对应的结果是空数组，不可以返回row[0].因为不存在
  if (result.rows.length === 0) {
    return null;
  }

  return mapWorkflowRow(result.rows[0]);
}

//更新workflow，根据id更新workflow的字段，返回更新后的数据，如果没有找到对应id的workflow，返回null
export async function updateWorkflow(
  id: string,
  input: {
    name: string;
    description?: string;
    nodes: unknown[];
    edges: unknown[];
  },
) {
  const result = await query(
    `
    update workflows
    set
      name = $2,
      description = $3,
      nodes_json = $4::jsonb,
      edges_json = $5::jsonb,
      updated_at = now()
    where id = $1
    returning *
    `,
    [
      id,
      input.name,
      input.description || "",
      JSON.stringify(input.nodes),
      JSON.stringify(input.edges),
    ],
  );

  if (result.rows.length === 0) {
    return null;
  }

  return mapWorkflowRow(result.rows[0]);
}

//删除一个workflow，根据id执行删除操作，返回一个布尔值表示是否删除成功，如果没有找到对应id的workflow，返回false
export async function deleteWorkflow(id: string) {
  const result = await query(
    `
    delete from workflows
    where id = $1
    returning id
    `,
    [id],
  );

  return result.rows.length > 0;
}
