// One triangle over the whole picture.
void main(uint i : SV_VertexID, out float4 p : SV_Position) { p = float4(i == 2 ? 3 : -1, i == 1 ? 3 : -1, 0, 1); }
