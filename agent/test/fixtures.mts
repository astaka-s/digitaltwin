/**
 * Stand-in plant systems for testing the agent: an OPC UA server (crusher
 * tags) and a Modbus TCP device (sump pump), with values that change.
 *   npx tsx agent/test/fixtures.mts   (OPC UA on 4841, Modbus on 5020)
 */
import { OPCUAServer } from 'node-opcua-server';
import { DataType, Variant, MessageSecurityMode, SecurityPolicy } from 'node-opcua-client';
import ModbusRTU from 'modbus-serial';

const OPC_PORT = Number(process.env.OPC_PORT ?? 4841);
const MB_PORT = Number(process.env.MB_PORT ?? 5020);
const t0 = Date.now();
const wave = (period: number, lo: number, hi: number) => lo + ((hi - lo) * (1 + Math.sin(((Date.now() - t0) / 1000 / period) * 2 * Math.PI))) / 2;

const server = new OPCUAServer({
  port: OPC_PORT,
  resourcePath: '/',
  buildInfo: { productName: 'Test crusher PLC' },
  securityModes: [MessageSecurityMode.None, MessageSecurityMode.SignAndEncrypt],
  securityPolicies: [SecurityPolicy.None, SecurityPolicy.Basic256Sha256],
  allowAnonymous: true,
});
await server.initialize();
const ns = server.engine.addressSpace!.getOwnNamespace();
const plant = ns.addObject({ organizedBy: server.engine.addressSpace!.rootFolder.objects, browseName: 'CR01' });
const motor = ns.addObject({ componentOf: plant, browseName: 'Motor' });
const v = (parent: typeof plant, name: string, type: DataType, get: () => number | boolean) =>
  ns.addVariable({ componentOf: parent, browseName: name, nodeId: `s=CR01.${parent === motor ? 'Motor.' : ''}${name}`, dataType: type, value: { get: () => new Variant({ dataType: type, value: get() }) } });
v(motor, 'Current', DataType.Double, () => Math.round(wave(20, 180, 320) * 10) / 10);
v(motor, 'Running', DataType.Boolean, () => true);
v(plant, 'Throughput', DataType.Double, () => Math.round(wave(30, 1800, 2600)));
v(plant, 'BearingTemp', DataType.Float, () => Math.round(wave(60, 55, 72) * 10) / 10);
await server.start();
console.log(`OPC UA on opc.tcp://localhost:${OPC_PORT} (ns=1;s=CR01.Motor.Current, CR01.Throughput, CR01.BearingTemp)`);

// Modbus: 40001 level (float32), 40003 flow ×10 (uint16), 00001 pump running.
const f32 = (x: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatBE(x);
  return [b.readUInt16BE(0), b.readUInt16BE(2)];
};
new ModbusRTU.ServerTCP(
  {
    getHoldingRegister: (addr: number) => {
      const lvl = f32(wave(40, 1.2, 3.8));
      return [lvl[0], lvl[1], Math.round(wave(25, 80, 140) * 10)][addr] ?? 0;
    },
    getInputRegister: () => 0,
    getCoil: () => true,
    getDiscreteInput: () => false,
    setRegister: () => {},
    setCoil: () => {},
  },
  { host: '0.0.0.0', port: MB_PORT, unitID: 1 },
);
console.log(`Modbus TCP on localhost:${MB_PORT} (40001 level float32, 40003 flow ×10, 00001 pump)`);
